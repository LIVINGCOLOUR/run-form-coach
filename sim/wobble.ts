// 仮想実験の材料（腰スマホ・ベルトやポーチの中の揺れ）：sim/phone-data.ts の骨盤の動き（研究データ RBDS の印から）に、
// 「骨盤に対してスマホが動く」ぶんを、ばね・ダンパーの力学で足して、スマホの加速度と角速度を作り直す。使うのは sim/phone-wobble.sim.ts
//
// 考え方（かたく付いたスマホは sim/phone-data.ts の virtualPhone と同じ。それとのちがいだけを足す）：
//   ・ベルトやポーチの「支点」は骨盤といっしょに動く（骨盤の印から作った動き）。スマホはその支点に、ばね・ダンパーでつながった重さ
//   ・ずれ（並進）：体の座標の前後・左右・上下に、それぞれのばね（固有の周波数 f、減衰の割合 ζ）。支点の加速度と重力（体の座標で見た
//     「支点が感じる力」＝ 加速度 − 重力）で揺さぶられる（台の上のばねの重さと同じ式）
//   ・まわり（回転）：体の x・y・z の軸まわりに、それぞれのばね。骨盤の角加速度と、支点からスマホの重心までの腕（lever）に
//     かかる力（支点が感じる力 ＋ ずれの加速度）のねじれで揺さぶられる。回転のしにくさは 重さ ×（回転半径² ＋ 腕²）
//   ・あそび（gap）：ポーチの中のすき間。すき間の中ではばねが効かず（減衰だけ）、端に当たるとばねが効く（片側だけ当たる形もこれで表す）
//   ・ゆっくりした傾き・ずれ（eq）：ばねの「落ち着く位置」を、時間とともに動かす（何分もかけて少しずつ傾く・ずり落ちる）。
//     すべり（急な傾き）は、落ち着く位置を急に変える（スマホはばねにしたがって、少し行きすぎてから落ち着く）
//   ・かたさ・あそびも時間で変えられる（だんだんゆるむ）。値は出力のコマ（毎秒60回）ごとに決め、その間は同じ
// スマホの値（PhoneMeasure）：
//   スマホの点 ＝ 支点 ＋ 骨盤の向き ×（ずれ ＋ まわり × 腕）。加速度は、支点の加速度に、骨盤の回転とスマホの動きのぶん
//   （q̈ ＋ 2Ω×q̇ ＋ Ω̇×q ＋ Ω×(Ω×q)、q は支点からスマホの点まで、体の座標）を足して出す（数で微分しない）
//   スマホの向き ＝ 骨盤の向き × まわり × 付け方。角速度 ＝ 骨盤の角速度 ＋ まわりの角速度（小さい角度とみなして θ̇）
//   重力を足して、スマホの座標に直し、毎秒60コマで読み取り、雑音と時刻のばらつきを足す（virtualPhone と同じ乱数の順）
// 入っていないもの：ばねの式は小さい角度・まっすぐな（ばねの強さが一定の）形。布のこすれ（クーロン摩擦）・スマホとポーチの間の
//   すべり・肌の上の揺れのくわしい形・着地の衝撃の細かい揺れ（印から作った骨盤の動きは 15Hz より上を落としている）は入れていない
import type { V3 } from './rbds'
import { rng } from './camera'
import { G } from '../src/modes/phone/simulate'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { applyT, apply, mul, nearestRotation, type Mat, type PelvisMarker, type PhoneOpts, type Place, type SmoothRun } from './phone-data'

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

// 微分（前後2コマずつの5点。sim/phone-data.ts と同じ式。そちらは外に出していないので、ここにも書く）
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
// コマの間の値（前後4コマの3次の曲線。Catmull–Rom。sim/phone-data.ts と同じ）
function at(x: number[], u: number): number {
  const i = Math.min(x.length - 3, Math.max(1, Math.floor(u)))
  const w = u - i
  const [p0, p1, p2, p3] = [x[i - 1], x[i], x[i + 1], x[i + 2]]
  return 0.5 * (2 * p1 + (p2 - p0) * w + (2 * p0 - 5 * p1 + 4 * p2 - p3) * w * w + (3 * p1 - p0 - 3 * p2 + p3) * w * w * w)
}

// ---- 骨盤の支点の動き ----

// 支点の動き（fps コマ/秒）。acc：支点の加速度（世界、重力なし）。R：体 → 世界。omega・alpha：骨盤の角速度・角加速度（世界）
export interface Track {
  fps: number
  n: number
  acc: V3[]
  R: Mat[]
  omega: V3[]
  alpha: V3[]
}

// ならした骨盤の動き（smoothRun）から、その場所（印の重み付きの平均 ＋ 骨盤といっしょに動くずれ）の動き
export function trackOf(sm: SmoothRun, p: Place): Track {
  const { fps, frames: n } = sm.run
  const pos = Array.from({ length: n }, (_, f) => {
    let x: V3 = [0, 0, 0]
    for (const k of Object.keys(p.w) as PelvisMarker[]) x = add(x, scale(sm.pos[k][f], p.w[k]!))
    return p.off ? add(x, apply(sm.R[f], p.off)) : x
  })
  const ac = [0, 1, 2].map((k) => d2(pos.map((x) => x[k]), 1 / fps))
  const al = [0, 1, 2].map((k) => d1(sm.omega.map((w) => w[k]), 1 / fps))
  return {
    fps, n,
    acc: pos.map((_, f) => [ac[0][f], ac[1][f], ac[2][f]] as V3),
    R: sm.R,
    omega: sm.omega,
    alpha: pos.map((_, f) => [al[0][f], al[1][f], al[2][f]] as V3),
  }
}

// 1本（30秒）を長い走りにする：同じ足の着地（着地を偶数個またぐ）から同じ足の着地までを切り出して、seconds 秒になるまでくり返す。
// トレッドミルの一定の速さなので、本当の走りは「同じ30秒弱のくり返し」になり、値の変わり方はどれもスマホの揺れのせい、と分かる。
// つなぎ目では、骨盤の向き・加速度が少し飛ぶ（その大きさを jump に返す）
export function tile(tr: Track, on: number[], seconds: number): { track: Track; period: number; jump: { accMs2: number; deg: number; usual: number } } {
  const ok = on.filter((t) => t > 0.5 && t < tr.n / tr.fps - 0.5)
  let k1 = ok.length - 1
  if ((k1 - 0) % 2) k1--
  const f0 = Math.round(ok[0] * tr.fps)
  const f1 = Math.round(ok[k1] * tr.fps)
  const len = f1 - f0
  const total = Math.ceil(seconds * tr.fps) + 10
  const idx = Array.from({ length: total }, (_, i) => f0 + (i % len))
  const R0 = tr.R[f0]
  const R1 = tr.R[f1]
  const rel = mul(R1, [0, 1, 2].map((i) => [R0[0][i], R0[1][i], R0[2][i]]))
  const deg = (Math.acos(Math.max(-1, Math.min(1, (rel[0][0] + rel[1][1] + rel[2][2] - 1) / 2))) * 180) / Math.PI
  const a0 = tr.acc[f0]
  const a1 = tr.acc[f1]
  return {
    track: { fps: tr.fps, n: total, acc: idx.map((i) => tr.acc[i]), R: idx.map((i) => tr.R[i]), omega: idx.map((i) => tr.omega[i]), alpha: idx.map((i) => tr.alpha[i]) },
    period: len / tr.fps,
    // usual：ふつうの、となりのコマとの加速度の差の真ん中（つなぎ目の飛びと比べるため）
    jump: { accMs2: Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]), deg, usual: (() => {
      const ds = tr.acc.slice(1).map((a, i) => Math.hypot(a[0] - tr.acc[i][0], a[1] - tr.acc[i][1], a[2] - tr.acc[i][2])).sort((x, y) => x - y)
      return ds[ds.length >> 1]
    })() },
  }
}

// ---- ベルト・ポーチの付き方 ----

// ばねの組（体の座標：x 前・y 左・z 上）。f：固有の周波数（Hz）、z：減衰の割合（ζ、1 で振動しない）、gap：あそびの片側の幅（並進は m、回転は rad）
export interface Mount {
  fT: V3
  zT: V3
  gapT: V3
  fR: V3
  zR: V3
  gapR: V3
  lever: V3 // 支点からスマホの点（重心とみなす）まで（体の座標、m）。回転のねじれの腕
  rg: number // スマホの重心まわりの回転半径（m）
}

// 2つの付き方の間（u：0 で a、1 で b）。周波数は掛け算の間（対数でまっすぐ）、ほかは足し算の間
export function blend(a: Mount, b: Mount, u: number): Mount {
  const w = Math.max(0, Math.min(1, u))
  const g = (x: number, y: number) => Math.exp(Math.log(x) * (1 - w) + Math.log(y) * w)
  const l = (x: number, y: number) => x * (1 - w) + y * w
  const v = (x: V3, y: V3, f: (p: number, q: number) => number): V3 => [f(x[0], y[0]), f(x[1], y[1]), f(x[2], y[2])]
  return { fT: v(a.fT, b.fT, g), zT: v(a.zT, b.zT, l), gapT: v(a.gapT, b.gapT, l), fR: v(a.fR, b.fR, g), zR: v(a.zR, b.zR, l), gapR: v(a.gapR, b.gapR, l), lever: v(a.lever, b.lever, l), rg: l(a.rg, b.rg) }
}

// 時間で変わるもの（秒 → 値）。なければ一定。eqT：落ち着く位置のずれ（m、体の座標）。eqR：落ち着く向きの傾き（rad、体の軸まわり）
export interface Plan {
  mount: Mount | ((t: number) => Mount)
  eqT?: (t: number) => V3
  eqR?: (t: number) => V3
}

// あそびの外に出たぶん
const dead = (x: number, gap: number) => (x > gap ? x - gap : x < -gap ? x + gap : 0)

// 回転ベクトル → 回転の行列（ロドリゲスの式）
export function rodrigues(w: V3): Mat {
  const th = Math.hypot(w[0], w[1], w[2])
  if (th < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const k = scale(w, 1 / th)
  const c = Math.cos(th)
  const s = Math.sin(th)
  const v = 1 - c
  return [
    [c + k[0] * k[0] * v, k[0] * k[1] * v - k[2] * s, k[0] * k[2] * v + k[1] * s],
    [k[1] * k[0] * v + k[2] * s, c + k[1] * k[1] * v, k[1] * k[2] * v - k[0] * s],
    [k[2] * k[0] * v - k[1] * s, k[2] * k[1] * v + k[0] * s, c + k[2] * k[2] * v],
  ]
}

export interface WobbleOut {
  ms: PhoneMeasure[]
  rel: { t: number; d: V3; th: V3 }[] // 出力のコマごとの、骨盤に対するずれ（m）とまわり（rad）
}

// 揺れるスマホの値。rigid なら、かたく付いたスマホ（支点から腕のぶんだけ離れた点に、骨盤といっしょに動く形で付ける）。M：付け方（スマホの座標 → 体の座標）
// 計算の刻みは 1/sub コマ（出力のコマを sub 個に割る。毎秒60コマ × 10 ＝ 毎秒600回、4次のルンゲ・クッタ。① で、ばねの伝わり方の式と比べて確かめる。刻みを50倍細かくしても、20Hz の伝わり方は 0.001% しか変わらなかった）
export function wobblePhone(tr: Track, plan: Plan, M: Mat, o: PhoneOpts & { sub?: number; rigid?: boolean } = {}): WobbleOut {
  const fs = o.fs ?? 60
  const sub = o.sub ?? 10
  const from = Math.max(o.from ?? 0.05, 3 / tr.fps)
  const to = Math.min(o.to ?? Infinity, (tr.n - 5) / tr.fps)
  const dt = 1 / (fs * sub)
  // 骨盤の座標で見た「支点が感じる力」（加速度 − 重力）と、骨盤の角速度・角加速度
  const sB = tr.acc.map((a, f) => applyT(tr.R[f], [a[0], a[1], a[2] + G]))
  const Om = tr.omega.map((w, f) => applyT(tr.R[f], w))
  const dOm = tr.alpha.map((w, f) => applyT(tr.R[f], w))
  const col = (xs: V3[], k: number) => xs.map((x) => x[k])
  const sBc = [0, 1, 2].map((k) => col(sB, k))
  const dOmc = [0, 1, 2].map((k) => col(dOm, k))
  const Omc = [0, 1, 2].map((k) => col(Om, k))
  const accc = [0, 1, 2].map((k) => col(tr.acc, k))
  const omc = [0, 1, 2].map((k) => col(tr.omega, k))
  const Rel = [0, 1, 2].map((r) => [0, 1, 2].map((k) => tr.R.map((x) => x[r][k])))
  const r = rng(o.seed ?? 1)
  const gb = o.gyroBias ?? 0
  const bias: V3 = [gb * r.gauss(), gb * r.gauss(), gb * r.gauss()]
  const out: WobbleOut = { ms: [], rel: [] }

  // ばねの状態：ずれ d・速さ v、まわり th・角速度 w（体の座標）。初めは、そのときの力で落ち着いた位置から始める
  const d: V3 = [0, 0, 0]
  const v: V3 = [0, 0, 0]
  const th: V3 = [0, 0, 0]
  const w: V3 = [0, 0, 0]
  let dd: V3 = [0, 0, 0] // ずれの加速度（最後の刻み）
  let dw: V3 = [0, 0, 0] // まわりの角加速度
  const mountAt = (t: number) => (typeof plan.mount === 'function' ? plan.mount(t) : plan.mount)
  const rigid = !!o.rigid
  if (!rigid) {
    const m0 = mountAt(0)
    const s0: V3 = [at(sBc[0], 0), at(sBc[1], 0), at(sBc[2], 0)]
    for (let k = 0; k < 3; k++) {
      const om = 2 * Math.PI * m0.fT[k]
      const e = -s0[k] / (om * om)
      d[k] = e + Math.sign(e) * m0.gapT[k] + (plan.eqT?.(0)[k] ?? 0)
      th[k] = plan.eqR?.(0)[k] ?? 0
    }
  }

  // 加速度と角加速度（u：骨盤のコマの番号・小数。x：いまの状態 [d, v, th, w]）。支点の力は、コマの間を3次の曲線で読む
  const deriv = (u: number, x: number[], m: Mount, eqT: V3, eqR: V3): { a: V3; b: V3 } => {
    const s: V3 = [at(sBc[0], u), at(sBc[1], u), at(sBc[2], u)]
    const al: V3 = [at(dOmc[0], u), at(dOmc[1], u), at(dOmc[2], u)]
    const a: V3 = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      const om = 2 * Math.PI * m.fT[k]
      a[k] = -om * om * dead(x[k] - eqT[k], m.gapT[k]) - 2 * m.zT[k] * om * x[3 + k] - s[k]
    }
    // まわり：腕（いまの向き）にかかる力（支点が感じる力 ＋ ずれの加速度。スマホは逆向きに引かれる）のねじれ
    const th: V3 = [x[6], x[7], x[8]]
    const arm = add(m.lever, cross(th, m.lever))
    const tq = cross(arm, scale(add(s, a), -1))
    const J = m.rg * m.rg + dot(m.lever, m.lever)
    const b: V3 = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      const om = 2 * Math.PI * m.fR[k]
      b[k] = -om * om * dead(x[6 + k] - eqR[k], m.gapR[k]) - 2 * m.zR[k] * om * x[9 + k] - al[k] + tq[k] / J
    }
    return { a, b }
  }
  // 1刻み進める（4次のルンゲ・クッタ。半陰的オイラーでは、毎秒3000回でも 20Hz の伝わり方が式から 6% ずれた）
  const step = (t: number, m: Mount, eqT: V3, eqR: V3) => {
    const x0 = [...d, ...v, ...th, ...w]
    const f = (x: number[], tt: number) => {
      const { a, b } = deriv(tt * tr.fps, x, m, eqT, eqR)
      return [x[3], x[4], x[5], ...a, x[9], x[10], x[11], ...b]
    }
    const k1 = f(x0, t)
    const k2 = f(x0.map((y, i) => y + (k1[i] * dt) / 2), t + dt / 2)
    const k3 = f(x0.map((y, i) => y + (k2[i] * dt) / 2), t + dt / 2)
    const k4 = f(x0.map((y, i) => y + k3[i] * dt), t + dt)
    const x1 = x0.map((y, i) => y + ((k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) * dt) / 6)
    for (let k = 0; k < 3; k++) {
      d[k] = x1[k]
      v[k] = x1[3 + k]
      th[k] = x1[6 + k]
      w[k] = x1[9 + k]
    }
    const e = deriv((t + dt) * tr.fps, x1, m, eqT, eqR)
    dd = e.a
    dw = e.b
  }

  // 出力の前に、初めの区間（from まで）も同じ刻みで進めておく
  let tNow = 0
  const zero: V3 = [0, 0, 0]
  const advance = (tEnd: number) => {
    if (rigid) return
    while (tNow < tEnd - 1e-12) {
      const m = mountAt(tNow)
      const eT = plan.eqT?.(tNow) ?? zero
      const eR = plan.eqR?.(tNow) ?? zero
      const n = Math.max(1, Math.round((Math.min(tEnd, tNow + 1 / fs) - tNow) / dt))
      for (let i = 0; i < n; i++) {
        step(tNow + i * dt, m, eT, eR)
      }
      tNow += n * dt
    }
  }

  for (let n = 0; from + n / fs <= to; n++) {
    const tau = from + n / fs
    advance(tau)
    const u = tau * tr.fps
    const R = nearestRotation([0, 1, 2].map((a) => [0, 1, 2].map((b) => at(Rel[a][b], u))))
    const acc: V3 = [at(accc[0], u), at(accc[1], u), at(accc[2], u)]
    const omW: V3 = [at(omc[0], u), at(omc[1], u), at(omc[2], u)]
    const OmB: V3 = [at(Omc[0], u), at(Omc[1], u), at(Omc[2], u)]
    const dOmB: V3 = [at(dOmc[0], u), at(dOmc[1], u), at(dOmc[2], u)]
    const lever = mountAt(tau).lever
    const Rr = rodrigues(th)
    const rr = apply(Rr, lever)
    const q = add(d, rr)
    const qd = add(v, cross(w, rr))
    const qdd = add(add(dd, cross(dw, rr)), cross(w, cross(w, rr)))
    const extra = add(add(qdd, scale(cross(OmB, qd), 2)), add(cross(dOmB, q), cross(OmB, cross(OmB, q))))
    const aW = add(acc, apply(R, extra))
    const D = mul(mul(R, Rr), M)
    const f = applyT(D, [aW[0], aW[1], aW[2] + G])
    const g = applyT(D, add(omW, apply(R, w)))
    const jit = Math.max(-0.4 / fs, Math.min(0.4 / fs, (o.jitter ?? 0) * r.gauss()))
    const na = [r.gauss(), r.gauss(), r.gauss()].map((x) => x * (o.accNoise ?? 0))
    const ng = [r.gauss(), r.gauss(), r.gauss()].map((x) => x * (o.gyroNoise ?? 0))
    const ms: PhoneMeasure = { t: tau + jit, ax: f[0] + na[0], ay: f[1] + na[1], az: f[2] + na[2] }
    if (o.gyro !== false) {
      ms.gx = g[0] + bias[0] + ng[0]
      ms.gy = g[1] + bias[1] + ng[1]
      ms.gz = g[2] + bias[2] + ng[2]
    }
    out.ms.push(ms)
    out.rel.push({ t: tau, d: [d[0], d[1], d[2]], th: [th[0], th[1], th[2]] })
  }
  return out
}

// 確かめ用：上下にだけ、周波数 f（Hz）・振幅 amp（m/s²）で揺れる支点（回らない）。台の上のばねの重さの、伝わり方の式と比べるため
export function sineTrack(f: number, amp: number, seconds: number, fps = 150): Track {
  const n = Math.round(seconds * fps)
  const I: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  return {
    fps, n,
    acc: Array.from({ length: n }, (_, i) => [0, 0, amp * Math.sin((2 * Math.PI * f * i) / fps)] as V3),
    R: Array.from({ length: n }, () => I),
    omega: Array.from({ length: n }, () => [0, 0, 0] as V3),
    alpha: Array.from({ length: n }, () => [0, 0, 0] as V3),
  }
}

// 台の上のばねの重さの、加速度の伝わり方（重さの加速度 ÷ 台の加速度）。r：揺れの周波数 ÷ 固有の周波数
export const transmissibility = (r: number, z: number) => Math.sqrt((1 + (2 * z * r) ** 2) / ((1 - r * r) ** 2 + (2 * z * r) ** 2))

