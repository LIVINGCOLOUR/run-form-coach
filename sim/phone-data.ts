// 仮想実験の材料（腰スマホ）：研究データ（RBDS、Fukuchi 2017、CC BY 4.0）の骨盤の印から「腰に付けたスマホが出すはずの値」を作り、
// 床反力と印から正解を出す。使うのは sim/phone.sim.ts
//
// スマホの値（src/modes/phone/signal.ts の PhoneMeasure。sensor.ts の toMeasure と同じ決まり）：
//   加速度：スマホの座標で見た、重力を含む加速度（m/s²）。止まっていると上向きに約 9.8（accelerationIncludingGravity と同じ）
//   角速度：スマホの座標で見た角速度（rad/s）
// 作り方：
//   1. 骨盤の印6つ（左右の ASIS・PSIS・腸骨稜）の欠けを埋める：ほかの印の集まりを重ねて運び（sim/rbds.ts の carry）、欠けの両端でのずれを
//      直線でつないで足す（つなぎ目に段ができると、2回微分で大きなとがりになるため）
//   2. 骨盤の向き：印6つの集まりを1コマずつ重ねた回転（剛体の回転）。走っている間の平均の向きを「体の向き」の基準にする
//      （付け方 [0,0,0] のスマホは、平均では x 前・y 左・z 上。simulate.ts と同じ）
//   3. スマホの位置：印の重み付きの平均（腰の後ろ＝左右の PSIS の真ん中 など）＋ 骨盤といっしょに動くずれ（体の座標、m）
//   4. 位置と向きを低域のフィルタ（バターワース、前へ・後ろへ1回ずつ）でならしてから、位置を2回微分して加速度に、向きの変化を角速度にする
//      （印の位置には約 0.04〜0.14mm の雑音があり、2回微分すると周波数の2乗で増えるので、微分の前にならす。切る周波数の決め方は sim/phone.sim.ts の CUT）
//   5. 重力を足し、スマホの向き（骨盤の向き × 付け方の回転）の座標に直し、毎秒60コマの時刻で読み取り、雑音と時刻のばらつきを足す
// 座標：ここでは simulate.ts と同じ 世界：x 前・y 左・z 上（m）。RBDS（X 前・Y 上・Z 右、mm）から直して使う
// 正解（床反力 300Hz と、ならす前の印 150Hz から。1歩ずつ）：
//   接地：上下の力が 50N を超えている間（sim/rbds.ts と同じ線。越えた時刻は前後のコマの間の直線で細かくする）
//   1歩の時間：着地から次の着地まで（左右の足を分けない）。ピッチ ＝ 60 ÷ 1歩の時間
//   有効接地時間：接地の中で、上下の力が体重を上回っている時間（Patoz 2021 の決め方。アプリの contactMs と同じもの）
//   ブレーキ：前後の力を着地から積分していき、いちばん下がったところ（減速が終わるところ）までの力積 ÷ 体の重さ（kg）＝ 着地で落ちた速さ（m/s）
//   上下動：スマホを付けた点の高さ（印）の、着地から次の着地までの振れ幅（cm）
//   腰の沈み込み：その点の高さの、着地のときから接地中のいちばん低いところまでの下がり（cm）
//   その点の本当の動き（アプリの計算の誤差と、腰という場所のせいを分けるため。ならした印から）：
//     その点の上下の加速度が 1g を上回る時間（床反力の有効接地時間にあたるもの）、その点の前後の速さの1歩の中の振れ幅（床反力のブレーキにあたるもの）
import { join } from 'node:path'
import { carry, marker, table, type V3 } from './rbds'
import { rng } from './camera'
import { G } from '../src/modes/phone/simulate'
import type { PhoneMeasure } from '../src/modes/phone/signal'

export type Mat = number[][] // 3×3（行の順）

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const mean3 = (ps: V3[]): V3 => scale(ps.reduce(add, [0, 0, 0]), 1 / ps.length)
const okV = (p: V3) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])

export const mul = (a: Mat, b: Mat): Mat => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]))
export const tr = (a: Mat): Mat => [0, 1, 2].map((i) => [a[0][i], a[1][i], a[2][i]])
export const apply = (a: Mat, v: V3): V3 => [a[0][0] * v[0] + a[0][1] * v[1] + a[0][2] * v[2], a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2], a[2][0] * v[0] + a[2][1] * v[1] + a[2][2] * v[2]]
// 転置をかける（aᵀ v）
export const applyT = (a: Mat, v: V3): V3 => [a[0][0] * v[0] + a[1][0] * v[1] + a[2][0] * v[2], a[0][1] * v[0] + a[1][1] * v[1] + a[2][1] * v[2], a[0][2] * v[0] + a[1][2] * v[1] + a[2][2] * v[2]]

const rad = (d: number) => (d * Math.PI) / 180
export const rotX = (d: number): Mat => [[1, 0, 0], [0, Math.cos(rad(d)), -Math.sin(rad(d))], [0, Math.sin(rad(d)), Math.cos(rad(d))]]
export const rotY = (d: number): Mat => [[Math.cos(rad(d)), 0, Math.sin(rad(d))], [0, 1, 0], [-Math.sin(rad(d)), 0, Math.cos(rad(d))]]
export const rotZ = (d: number): Mat => [[Math.cos(rad(d)), -Math.sin(rad(d)), 0], [Math.sin(rad(d)), Math.cos(rad(d)), 0], [0, 0, 1]]
// 付け方：スマホの座標 → 体の座標。体に対する x・y・z 回りの回転（度）。src/modes/phone/simulate.ts の deviceToBody と同じ順（そちらは外に出していないので、
// ここに同じ式を書き、同じ値になることを sim/phone.sim.ts の ① で確かめている）
export const deviceToBody = (o: V3): Mat => mul(rotZ(o[2]), mul(rotY(o[1]), rotX(o[0])))

// いちばん近い回転（行列を、回転の行列に直す）。X ← (X + X⁻ᵀ) ÷ 2 のくり返し（ニュートン法）。回転に近い行列でだけ使う
export function nearestRotation(a: Mat): Mat {
  let x = a
  for (let k = 0; k < 30; k++) {
    const c = [cross(x[1] as V3, x[2] as V3), cross(x[2] as V3, x[0] as V3), cross(x[0] as V3, x[1] as V3)]
    const det = x[0][0] * c[0][0] + x[0][1] * c[0][1] + x[0][2] * c[0][2]
    let d = 0
    const nx = x.map((r, i) =>
      r.map((v, j) => {
        const y = (v + c[i][j] / det) / 2
        d = Math.max(d, Math.abs(y - v))
        return y
      }),
    )
    x = nx
    if (d < 1e-14) break
  }
  return x
}

// 低域のフィルタ：2次のバターワースを前へ・後ろへ1回ずつ（合わせて4次、時刻のずれなし）。2回かけたあとに fc でちょうど半分の力（−3dB）になるよう、
// 1回ぶんの切る周波数を直す（÷ 0.802）。端は、端の値を中心に折り返した値を1秒ぶん足してからかける
export function butter(x: number[], fs: number, fc: number): number[] {
  const k = Math.tan((Math.PI * (fc / 0.802)) / fs)
  const q = Math.SQRT1_2
  const n = 1 / (1 + k / q + k * k)
  const b0 = k * k * n
  const a1 = 2 * (k * k - 1) * n
  const a2 = (1 - k / q + k * k) * n
  const pass = (v: number[]) => {
    const y = new Array<number>(v.length)
    let x1 = v[0]
    let x2 = v[0]
    let y1 = v[0]
    let y2 = v[0]
    for (let i = 0; i < v.length; i++) {
      const o = b0 * (v[i] + 2 * x1 + x2) - a1 * y1 - a2 * y2
      x2 = x1
      x1 = v[i]
      y2 = y1
      y1 = o
      y[i] = o
    }
    return y
  }
  const pad = Math.min(x.length - 1, Math.round(fs))
  const head = Array.from({ length: pad }, (_, i) => 2 * x[0] - x[pad - i])
  const tail = Array.from({ length: pad }, (_, i) => 2 * x[x.length - 1] - x[x.length - 2 - i])
  return pass(pass([...head, ...x, ...tail]).reverse()).reverse().slice(pad, pad + x.length)
}

// 微分（前後2コマずつの5点。150Hz で 20Hz の波でも誤差 1.5% 以内）。両端の2コマは、いちばん近い値
function d1(x: number[], dt: number): number[] {
  const n = x.length
  const y = x.map((_, i) => (i < 2 || i > n - 3 ? NaN : (-x[i + 2] + 8 * x[i + 1] - 8 * x[i - 1] + x[i - 2]) / (12 * dt)))
  return y.map((v, i) => (i < 2 ? y[2] : i > n - 3 ? y[n - 3] : v))
}
function d2(x: number[], dt: number): number[] {
  const n = x.length
  const y = x.map((_, i) => (i < 2 || i > n - 3 ? NaN : (-x[i + 2] + 16 * x[i + 1] - 30 * x[i] + 16 * x[i - 1] - x[i - 2]) / (12 * dt * dt)))
  return y.map((v, i) => (i < 2 ? y[2] : i > n - 3 ? y[n - 3] : v))
}
// コマの間の値（前後4コマの3次の曲線。Catmull–Rom）。u はコマの番号（小数）
function at(x: number[], u: number): number {
  const i = Math.min(x.length - 3, Math.max(1, Math.floor(u)))
  const w = u - i
  const [p0, p1, p2, p3] = [x[i - 1], x[i], x[i + 1], x[i + 2]]
  return 0.5 * (2 * p1 + (p2 - p0) * w + (2 * p0 - 5 * p1 + 4 * p2 - p3) * w * w + (3 * p1 - p0 - 3 * p2 + p3) * w * w * w)
}

// ---- 骨盤の印 → 位置と向き ----

export const PELVIS = ['R.ASIS', 'L.ASIS', 'R.PSIS', 'L.PSIS', 'R.Iliac.Crest', 'L.Iliac.Crest'] as const
export type PelvisMarker = (typeof PELVIS)[number]

export interface PelvisRun {
  fps: number
  frames: number
  pos: Record<PelvisMarker, V3[]> // 欠けを埋めた印の位置（世界：x 前・y 左・z 上、m。ならす前）
  R: Mat[] // 体 → 世界の回転（ならす前）。体の座標は、走っている間の平均の向きで世界と同じ（x 前・y 左・z 上）
  shape: Record<PelvisMarker, V3> // 印の並び（体の座標、m。左右の PSIS の真ん中から）
  missing: number // 欠けていたコマ（印ごとに数えた合計）
  missingBy: Record<PelvisMarker, number> // 印ごとの欠けていたコマ
  longest: number // いちばん長い欠け（コマ）
  lineFilled: number // ほかの印が3つそろわず、直線でつないだコマ
  fitMm: number // 印の集まりを硬い塊として重ねたときの残り（mm、二乗平均）。骨盤の印は皮膚の上なので、硬い塊からは少しずれる
}

// RBDS の座標（X 前・Y 上・Z 右、mm）→ 世界（x 前・y 左・z 上、m）
const toWorld = (p: V3): V3 => [p[0] / 1000, -p[2] / 1000, p[1] / 1000]

// src：印ごとの位置（RBDS の座標、mm。見えていないコマは NaN）
// names：使う印（既定は6つ全部）。腸骨稜の印がないデータ（Van Hooren 2024 は ASIS・PSIS の4つだけ。sim/phone-change.sim.ts）では4つを渡す。
//   pos・shape・missingBy には、渡した印だけが入る。欠けを埋めるのに、ほかの印が3つ要るのは同じ
export function pelvisFromMarkers(src: Partial<Record<PelvisMarker, V3[]>>, fps: number, names: readonly PelvisMarker[] = PELVIS): PelvisRun {
  const N = src[names[0]]!.length
  const P = names.map((n) => src[n]!.map(toWorld)) // [印][コマ]
  const has = P.map((ps) => ps.map(okV))

  // 1. 重ね合わせの基準の形：印が全部そろったコマを、真ん中の1コマに重ねて平均する
  const complete: number[] = []
  for (let i = 0; i < N; i++) if (has.every((h) => h[i])) complete.push(i)
  if (complete.length < 10) throw new Error('骨盤の印がそろうコマが足りません')
  const ref0 = P.map((ps) => ps[complete[complete.length >> 1]])
  const every = Math.max(1, Math.floor(complete.length / 200))
  let sum: V3[] = names.map(() => [0, 0, 0])
  let cnt = 0
  for (let k = 0; k < complete.length; k += every) {
    const fr = P.map((ps) => ps[complete[k]])
    sum = sum.map((s, m) => add(s, carry(fr, fr[m], [ref0])[0]))
    cnt++
  }
  const ref = sum.map((s) => scale(s, 1 / cnt))

  // 2. 欠けを埋める：欠けの間ずっと見えているほかの印（3つ以上）の集まりで運び、両端でのずれを直線でつないで足す
  const F = P.map((ps) => ps.slice())
  let missing = 0
  let longest = 0
  let lineFilled = 0
  const missingBy = {} as PelvisRun['missingBy']
  for (let m = 0; m < names.length; m++) {
    missingBy[names[m]] = has[m].filter((h) => !h).length
    let i = 0
    while (i < N) {
      if (has[m][i]) {
        i++
        continue
      }
      let j = i
      while (j < N && !has[m][j]) j++
      missing += j - i
      longest = Math.max(longest, j - i)
      const lo = Math.max(0, i - 1)
      const hi = Math.min(N - 1, j)
      const L = i > 0 ? P[m][i - 1] : null
      const Rr = j < N ? P[m][j] : null
      const others = names.map((_, k) => k).filter((k) => k !== m && has[k].slice(lo, hi + 1).every(Boolean))
      const u = (f: number) => (f - (i - 1)) / (j - (i - 1))
      if (others.length >= 3) {
        const pred = carry(others.map((k) => ref[k]), ref[m], Array.from({ length: hi - lo + 1 }, (_, f) => others.map((k) => P[k][lo + f])))
        const eL = L ? sub(L, pred[i - 1 - lo]) : null
        const eR = Rr ? sub(Rr, pred[j - lo]) : null
        for (let f = i; f < j; f++) F[m][f] = add(pred[f - lo], eL && eR ? add(eL, scale(sub(eR, eL), u(f))) : (eL ?? eR ?? [0, 0, 0]))
      } else {
        if (!L && !Rr) throw new Error(`${names[m]} がありません`)
        lineFilled += j - i
        for (let f = i; f < j; f++) F[m][f] = L && Rr ? add(L, scale(sub(Rr, L), u(f))) : (L ?? Rr)!
      }
      i = j
    }
  }

  // 3. 骨盤の向き：基準の形を1コマずつ重ねた回転。carry は点を運ぶ道具なので、真ん中の点と、そこから x・y・z に1ずつ離れた点を運んで、回転の行列を出す
  const frames = Array.from({ length: N }, (_, f) => F.map((ps) => ps[f]))
  const c = mean3(ref)
  const p0 = carry(ref, c, frames)
  const axes = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[]).map((e) => carry(ref, add(c, e), frames))
  const Rraw: Mat[] = p0.map((o, f) => {
    const cols = axes.map((a) => sub(a[f], o))
    return [0, 1, 2].map((r) => [cols[0][r], cols[1][r], cols[2][r]])
  })
  let ss = 0
  for (let f = 0; f < N; f++)
    for (let m = 0; m < names.length; m++) {
      const d = sub(add(apply(Rraw[f], sub(ref[m], c)), p0[f]), F[m][f])
      ss += d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
    }
  // 走っている間の平均の向きを、体の向きの基準にする（平均の向きのとき、体の座標＝世界の座標）
  const avg = [0, 1, 2].map((r) => [0, 1, 2].map((k) => Rraw.reduce((s, R) => s + R[r][k], 0) / N))
  const Rbar = nearestRotation(avg)
  const R = Rraw.map((x) => mul(x, tr(Rbar)))
  const psis = scale(add(ref[names.indexOf('R.PSIS')], ref[names.indexOf('L.PSIS')]), 0.5)
  const pos = {} as PelvisRun['pos']
  const shape = {} as PelvisRun['shape']
  names.forEach((n, m) => {
    pos[n] = F[m]
    shape[n] = apply(Rbar, sub(ref[m], psis))
  })
  return { fps, frames: N, pos, R, shape, missing, missingBy, longest, lineFilled, fitMm: Math.sqrt(ss / (N * names.length)) * 1000 }
}

// RBDS の1本（速さ：'25'・'35'・'45'）の骨盤の印を読む
export function loadPelvisRun(dir: string, id: string, speed: string): PelvisRun {
  const t = table(join(dir, `${id}runT${speed}markers.txt`))
  const src = {} as Record<PelvisMarker, V3[]>
  for (const n of PELVIS) src[n] = marker(t, n)
  return pelvisFromMarkers(src, 150)
}

// ならした位置と向き、角速度（世界の座標）
export interface SmoothRun {
  run: PelvisRun
  fc: number
  pos: Record<PelvisMarker, V3[]>
  R: Mat[]
  omega: V3[] // rad/s
}

export function smoothRun(run: PelvisRun, fc: number): SmoothRun {
  const { fps, frames: N } = run
  const lp = (get: (f: number) => number) => butter(Array.from({ length: N }, (_, f) => get(f)), fps, fc)
  const pos = {} as SmoothRun['pos']
  for (const n of Object.keys(run.pos) as PelvisMarker[]) {
    const c = [0, 1, 2].map((k) => lp((f) => run.pos[n][f][k]))
    pos[n] = Array.from({ length: N }, (_, f) => [c[0][f], c[1][f], c[2][f]] as V3)
  }
  // 向き：行列の9つの値をならしてから、回転の行列に直す（骨盤の回転は ±十数度までなので、回転の角度をならすのとほぼ同じ）
  const el = [0, 1, 2].map((r) => [0, 1, 2].map((k) => lp((f) => run.R[f][r][k])))
  const R = Array.from({ length: N }, (_, f) => nearestRotation([0, 1, 2].map((r) => [0, 1, 2].map((k) => el[r][k][f]))))
  // 角速度（世界の座標）：ω ＝ ½ Σ e_k × ė_k（e_k は体の3つの軸＝行列の列）
  const de = [0, 1, 2].map((r) => [0, 1, 2].map((k) => d1(R.map((x) => x[r][k]), 1 / fps)))
  const omega = R.map((x, f) => {
    let w: V3 = [0, 0, 0]
    for (let k = 0; k < 3; k++) w = add(w, cross([x[0][k], x[1][k], x[2][k]], [de[0][k][f], de[1][k][f], de[2][k][f]]))
    return scale(w, 0.5)
  })
  return { run, fc, pos, R, omega }
}

// スマホを付ける場所：印の重み付きの平均 ＋ 骨盤といっしょに動くずれ（体の座標：x 前・y 左・z 上、m）
export interface Place {
  w: Partial<Record<PelvisMarker, number>>
  off?: V3
}
const placePos = (pos: Record<PelvisMarker, V3[]>, R: Mat[], p: Place, f: number): V3 => {
  let x: V3 = [0, 0, 0]
  for (const n of PELVIS) if (p.w[n]) x = add(x, scale(pos[n][f], p.w[n]!))
  return p.off ? add(x, apply(R[f], p.off)) : x
}
// その場所の高さ（m。ならす前の印から。正解に使う）
export const heightOf = (run: PelvisRun, p: Place): number[] => Array.from({ length: run.frames }, (_, f) => placePos(run.pos, run.R, p, f)[2])

// その場所の動き（ならした位置から。スマホの値のもとと同じもの）：前後の速さ（m/s）と上下の加速度（m/s²、重力は含まない）
export function motionOf(sm: SmoothRun, p: Place): { vx: number[]; az: number[] } {
  const { fps, frames: N } = sm.run
  const pos = Array.from({ length: N }, (_, f) => placePos(sm.pos, sm.R, p, f))
  return { vx: d1(pos.map((x) => x[0]), 1 / fps), az: d2(pos.map((x) => x[2]), 1 / fps) }
}

export interface PhoneOpts {
  fs?: number // 1秒のコマ数（既定 60。iPhone の DeviceMotion）
  from?: number // 読み取る区間（秒）
  to?: number
  accNoise?: number // 加速度の雑音（m/s²、1つの軸の標準偏差）
  gyroNoise?: number // 角速度の雑音（rad/s）
  gyroBias?: number // 角速度の一定のずれ（rad/s。1本ごとに乱数で決める、その標準偏差）
  jitter?: number // 時刻のばらつき（秒、標準偏差）。値は決まった間隔で測られ、アプリに届く時刻だけがばらつく形
  gyro?: boolean // false なら角速度を付けない（ジャイロのない端末）
  seed?: number
}
export interface Virtual {
  ms: PhoneMeasure[]
  up: V3[] // 本当の上向き（スマホの座標）。コマごと
  fwd: V3[] // 本当の前向き（スマホの座標）
}

// 仮想のスマホの値。M：付け方（スマホの座標 → 体の座標）
export function virtualPhone(sm: SmoothRun, place: Place, M: Mat, o: PhoneOpts = {}): Virtual {
  const { fps, frames: N } = sm.run
  const fs = o.fs ?? 60
  const from = Math.max(o.from ?? 0.05, 3 / fps)
  const to = Math.min(o.to ?? Infinity, (N - 5) / fps)
  const p = Array.from({ length: N }, (_, f) => placePos(sm.pos, sm.R, place, f))
  const acc = [0, 1, 2].map((k) => d2(p.map((x) => x[k]), 1 / fps))
  const om = [0, 1, 2].map((k) => sm.omega.map((w) => w[k]))
  const el = [0, 1, 2].map((r) => [0, 1, 2].map((k) => sm.R.map((x) => x[r][k])))
  const r = rng(o.seed ?? 1)
  const gb = o.gyroBias ?? 0
  const bias: V3 = [gb * r.gauss(), gb * r.gauss(), gb * r.gauss()]
  const out: Virtual = { ms: [], up: [], fwd: [] }
  for (let n = 0; from + n / fs <= to; n++) {
    const tau = from + n / fs
    const u = tau * fps
    const D = mul(nearestRotation([0, 1, 2].map((a) => [0, 1, 2].map((b) => at(el[a][b], u)))), M) // スマホ → 世界
    const f = applyT(D, [at(acc[0], u), at(acc[1], u), at(acc[2], u) + G])
    const w = applyT(D, [at(om[0], u), at(om[1], u), at(om[2], u)])
    // 乱数は、使わないときも同じ順に引く（雑音の種類を1つ切っても、ほかの雑音の出方が変わらないように）
    const jit = Math.max(-0.4 / fs, Math.min(0.4 / fs, (o.jitter ?? 0) * r.gauss()))
    const na = [r.gauss(), r.gauss(), r.gauss()].map((g) => g * (o.accNoise ?? 0))
    const ng = [r.gauss(), r.gauss(), r.gauss()].map((g) => g * (o.gyroNoise ?? 0))
    const m: PhoneMeasure = { t: tau + jit, ax: f[0] + na[0], ay: f[1] + na[1], az: f[2] + na[2] }
    if (o.gyro !== false) {
      m.gx = w[0] + bias[0] + ng[0]
      m.gy = w[1] + bias[1] + ng[1]
      m.gz = w[2] + bias[2] + ng[2]
    }
    out.ms.push(m)
    out.up.push(applyT(D, [0, 0, 1]))
    out.fwd.push(applyT(D, [1, 0, 0]))
  }
  return out
}

// ---- 床反力と正解 ----

export interface Forces {
  rate: number
  fz: number[] // 上下の力（N、上向きが正）
  fap: number[] // 前後の力（N、前向きが正。着地の直後は負＝ブレーキ）
  fml: number[] // 左右の力（N、左向きが正）
  bw: number // 体重（N）：最初の着地から最後の着地までの、上下の力の平均（一定の速さで走っていれば体重に等しい）
  flipped: boolean // 前後の力の向きを逆にしたか（接地の始めの3割の平均が正だったとき）
  contacts: { on: number; off: number }[] // 接地（秒）
}

export function forcesFrom(fz: number[], fx: number[], fzr: number[], rate: number): Forces {
  const TH = 50
  const contacts: Forces['contacts'] = []
  let on = -1
  for (let j = 1; j < fz.length; j++) {
    if (fz[j] > TH && fz[j - 1] <= TH) on = (j - 1 + (TH - fz[j - 1]) / (fz[j] - fz[j - 1])) / rate
    if (fz[j] <= TH && fz[j - 1] > TH && on >= 0) {
      const off = (j - 1 + (fz[j - 1] - TH) / (fz[j - 1] - fz[j])) / rate
      if (off - on > 0.08) contacts.push({ on, off }) // 床反力のごく短いとがりは接地ではない（sim/rbds.ts と同じ）
      on = -1
    }
  }
  let bw = NaN
  if (contacts.length >= 2) {
    const j0 = Math.round(contacts[0].on * rate)
    const j1 = Math.round(contacts[contacts.length - 1].on * rate)
    let s = 0
    for (let j = j0; j < j1; j++) s += fz[j]
    bw = s / (j1 - j0)
  }
  let early = 0
  for (const c of contacts) for (let j = Math.round(c.on * rate); j < Math.round((c.on + 0.3 * (c.off - c.on)) * rate); j++) early += fx[j]
  const flipped = early > 0
  return { rate, fz, fap: flipped ? fx.map((v) => -v) : fx, fml: fzr.map((v) => -v), bw, flipped, contacts }
}

// RBDS の床反力（300Hz。Fx 前後・Fy 上下・Fz 左右〔右が正〕、N）
export function loadForces(dir: string, id: string, speed: string): Forces {
  const f = table(join(dir, `${id}runT${speed}forces.txt`))
  const col = (n: string) => f.rows.map((r) => r[f.col(n)])
  return forcesFrom(col('Fy'), col('Fx'), col('Fz'), 300)
}

// 1歩の正解
export interface StepTruth {
  on: number // 着地（秒）
  off: number // 離地
  next: number // 次の着地
  step: number // 1歩の時間（秒）
  contact: number // 接地時間（秒）
  eff: number // 有効接地時間（秒）
  brake: number // ブレーキ（m/s）
  bounce: number // 上下動（cm）
  sink: number // 腰の沈み込み（cm）
  effPoint: number // その点の上下の加速度が 1g を上回る時間（秒。着地から次の着地までの間）。motion を渡さなければ NaN
  swing: number // その点の前後の速さの振れ幅（m/s。着地から次の着地までの間。始めと終わりの速さの差は直線で引く）。motion を渡さなければ NaN
}

// z：スマホを付けた点の高さ（m、fps コマ/秒。ならす前）。motion：その点の動き（motionOf）
export function stepTruths(F: Forces, z: number[], fps: number, motion?: { vx: number[]; az: number[] }): StepTruth[] {
  const out: StepTruth[] = []
  const mass = F.bw / G
  const zAt = (t: number) => {
    const u = Math.min(z.length - 1.000001, Math.max(0, t * fps))
    const i = Math.floor(u)
    return z[i] + (z[i + 1] - z[i]) * (u - i)
  }
  for (let k = 0; k + 1 < F.contacts.length; k++) {
    const { on, off } = F.contacts[k]
    const next = F.contacts[k + 1].on
    if (next * fps > z.length - 1) break
    // 有効接地時間：体重を上回っている時間（コマの間は直線）
    let eff = 0
    for (let j = Math.ceil(on * F.rate); j + 1 <= Math.floor(off * F.rate); j++) {
      const a = F.fz[j] - F.bw
      const b = F.fz[j + 1] - F.bw
      eff += a > 0 && b > 0 ? 1 : a > 0 && b <= 0 ? a / (a - b) : a <= 0 && b > 0 ? b / (b - a) : 0
    }
    // ブレーキ：前後の力を着地から足していき、いちばん下がったところまで
    let J = 0
    let low = 0
    for (let j = Math.round(on * F.rate); j < Math.round(off * F.rate); j++) {
      J += (F.fap[j] + F.fap[j + 1]) / 2 / F.rate
      low = Math.min(low, J)
    }
    const z0 = zAt(on)
    let zmin = z0
    for (let i = Math.ceil(on * fps); i <= Math.floor(off * fps); i++) zmin = Math.min(zmin, z[i])
    let lo = Infinity
    let hi = -Infinity
    for (let i = Math.ceil(on * fps); i <= Math.floor(next * fps); i++) {
      lo = Math.min(lo, z[i])
      hi = Math.max(hi, z[i])
    }
    let effPoint = NaN
    let swing = NaN
    if (motion) {
      const i0 = Math.ceil(on * fps)
      const i1 = Math.floor(next * fps)
      effPoint = 0
      for (let i = i0; i < i1; i++) {
        const a = motion.az[i]
        const b = motion.az[i + 1]
        effPoint += a > 0 && b > 0 ? 1 : a > 0 && b <= 0 ? a / (a - b) : a <= 0 && b > 0 ? b / (b - a) : 0
      }
      effPoint /= fps
      let vlo = Infinity
      let vhi = -Infinity
      for (let i = i0; i <= i1; i++) {
        const v = motion.vx[i] - motion.vx[i0] - ((motion.vx[i1] - motion.vx[i0]) * (i - i0)) / (i1 - i0)
        vlo = Math.min(vlo, v)
        vhi = Math.max(vhi, v)
      }
      swing = vhi - vlo
    }
    out.push({ on, off, next, step: next - on, contact: off - on, eff: eff / F.rate, brake: -low / mass, bounce: (hi - lo) * 100, sink: (z0 - zmin) * 100, effPoint, swing })
  }
  return out
}

// 床反力そのもの（体の重心の加速度）を、スマホの値の形にする。腰のスマホではなく「重心に付いた、回らないセンサー」。アプリの数え方そのものの誤差を見るため。
// 角速度は付けない（回らないので、付けても同じ）
export function comPhone(F: Forces, M: Mat, o: PhoneOpts = {}): PhoneMeasure[] {
  const fs = o.fs ?? 60
  const mass = F.bw / G
  const r = rng(o.seed ?? 1)
  const lin = (x: number[], u: number) => {
    const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
    return x[i] + (x[i + 1] - x[i]) * (u - i)
  }
  const ms: PhoneMeasure[] = []
  const from = o.from ?? 0.05
  const to = Math.min(o.to ?? Infinity, (F.fz.length - 2) / F.rate)
  for (let n = 0; from + n / fs <= to; n++) {
    const tau = from + n / fs
    const u = tau * F.rate
    const f = applyT(M, [lin(F.fap, u) / mass, lin(F.fml, u) / mass, lin(F.fz, u) / mass])
    const jit = Math.max(-0.4 / fs, Math.min(0.4 / fs, (o.jitter ?? 0) * r.gauss()))
    const na = [r.gauss(), r.gauss(), r.gauss()].map((g) => g * (o.accNoise ?? 0))
    ms.push({ t: tau + jit, ax: f[0] + na[0], ay: f[1] + na[1], az: f[2] + na[2] })
  }
  return ms
}
