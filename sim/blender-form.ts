// 仮想実験の材料（崩れた走り）：研究データ（RBDS）のふつうの走りから、同じ人・同じピッチ・同じ速さのまま、腰落ち・弾む・足を前に出しすぎる走りを作る。
// 作ったものは sim/blender/body.py（ik のかたち）に渡して Blender の体を動かす。使うのは sim/blender-form.sim.ts
//
// 考え方（骨盤を一定の量だけ下げるのではなく、接地と空中の時間と、床反力〔＝重心の動き〕の形そのものを変える）：
//   1. 1歩ずつ、床反力の接地（50N を超える間）を、左右どちらの足かに分ける（接地の真ん中で、足裏の点が低いほうの足。sim/blender-data.ts の足裏の点）
//   2. 1歩の時間 T（着地から次の着地）は元のまま（ピッチを変えない）。接地の時間 tc を崩れに合わせて変え、空中の時間は T − tc になる
//   3. 新しい床反力：元の床反力（上下・前後）を、接地の中で時間の向きに伸び縮みさせ、大きさを tc ÷ tc' 倍する（1歩の力積は元のまま
//      ＝ 1周の上下の加速度の平均は 0、速さも変わらない）。接地の時間を変えないときは、元の床反力そのもの
//   4. 骨盤の動き：重心の加速度の変わりぶん（新しい床反力 − 元の床反力）÷ 体の重さ を2回積分して、元の骨盤の動きに足す
//      （骨盤と重心の相対の動きは元のまま、とみなす。これは仮定）。前後も同じ
//   5. 足：左右の足ごとに、時間を伸び縮みさせる（新しい接地 → 元の接地、新しい振り → 元の振り）。接地の間は、足がベルトといっしょに
//      動くよう前後をずらす（ずれ c(t) ＝ −v(t − w(t))、v はベルトの速さ、w は元の時刻）。振りの間は、離地と次の着地のずれをなめらかにつなぐ
//   6. 足を前に出しすぎるときは、足が前にあるぶん、床反力が脚に沿って後ろ向きになる（ブレーキが増える）：前後の力に −上下の力 × ずれ ÷ 股関節の高さ を足し、
//      1歩の前後の力積が元と同じになるよう、前向き（蹴り出し）のぶんを大きくする（速さを保つ）。ほかの崩れも、足がずれたぶんは同じ式で入る
//   7. 腰の平均の高さ：足が床に届き、脚がいちばん伸びたコマ（股関節〜足首 ÷ 脚の長さ）が、元の走りの 99.5%（体の脚の長さの基準）を越えない高さまで下げる（上げはしない）
// 崩れの大きさ（根拠は FORMS の source）：
//   腰落ち：McMahon, Valiant & Frederick 1987（J Appl Physiol 62:2326。本文は読めず、PubMed の要旨だけ）の無次元の数 uω0/g
//     （u は着地の上下の速さ、ω0 は体をばねと重さとみたときの固有の角振動数）。要旨：ふつうは 1 近く、深く曲げると空中がほとんどなくなり 0 に近づく。
//     ばねと重さの形では接地 tc ≈ π/ω0、u ＝ g·tf/2 なので uω0/g ≈ π·tf/(2·tc)。この数を元の何倍にするかを、
//     Khassetarash & Edwards 2026（bioRxiv 査読前、9人、秒速2.8m）の Groucho（接地 319ms・空中 33ms）・Ex Groucho（342・22）と
//     ふつう（297・64）から出した（0.48 倍・0.30 倍）。深いは要旨の「空中がほとんどなくなる」を 0.10 倍とした（仮の値）
//   弾む：Lussiana 2017（Eur J Sport Sci、54人、時速10〜18km）の表I：aerial（弾む）は terrestrial より、頭の上下動が 1.16〜1.19 倍（速さごと）。
//     重心の上下の振れ幅をこの倍（1.17）にする接地の時間を探す（人どうしの差で、同じ人が変えたときの数ではない）。大きく弾むは 1.35 倍（仮の値）
//   足を前に：本人の記録（2026-11-02、わざと前に着いた区間。sim/overstride.sim.ts の先頭）のかかとの前 +0.15 × 脚の長さ。
//     離地の位置は元のまま、着地だけ前（接地が +0.15 × 脚の長さ ÷ ベルトの速さ だけ長くなる）。半分の 0.075 も作る（仮の値）。
//     Lieberman 2015（J Exp Biol 218:3406）は、股関節より前に着くほどブレーキが大きい（標準化した係数 0.89）と書くが、絶対の大きさは本文の表（画像）で読めなかった
import type { V3 } from './rbds'
import type { BodyJob, BodyData, Side } from './blender-data'
import { butter, forcesFrom, type Forces } from './phone-data'
import { G } from '../src/modes/phone/simulate'

export type FormKind = 'normal' | 'sit' | 'bounce' | 'over'
export interface FormSpec {
  key: string
  name: string
  kind: FormKind
  level: number // sit：uω0/g を元の何倍に。bounce：重心の上下の振れ幅を何倍に。over：着地を何 × 脚の長さ 前に
  source: string
}
export const FORMS: FormSpec[] = [
  { key: 'normal', name: 'ふつう', kind: 'normal', level: 1, source: '研究データの走りそのまま（足の骨の置き方だけ ik のかたち）' },
  { key: 'sit1', name: '腰落ち 浅い', kind: 'sit', level: 0.48, source: 'Khassetarash & Edwards 2026（査読前）の Groucho' },
  { key: 'sit2', name: '腰落ち 中', kind: 'sit', level: 0.3, source: 'Khassetarash & Edwards 2026（査読前）の Ex Groucho' },
  { key: 'sit3', name: '腰落ち 深い', kind: 'sit', level: 0.1, source: 'McMahon 1987 の要旨「空中がほとんどなくなる」（0.1 倍は仮の値）' },
  { key: 'bounce1', name: '弾む', kind: 'bounce', level: 1.17, source: 'Lussiana 2017 表I の aerial ÷ terrestrial（人どうしの差）' },
  { key: 'bounce2', name: '大きく弾む', kind: 'bounce', level: 1.35, source: '仮の値（弾むの約2倍の変化）' },
  { key: 'over1', name: '足を前に 少し', kind: 'over', level: 0.075, source: '仮の値（本人の記録の半分）' },
  { key: 'over2', name: '足を前に', kind: 'over', level: 0.15, source: '本人の記録（2026-11-02 のわざと前に着いた区間）' },
]

const lerp = (x: ArrayLike<number>, u: number) => {
  const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
  const w = Math.min(1, Math.max(0, u - i))
  return x[i] + (x[i + 1] - x[i]) * w
}
const smooth = (u: number) => u * u * (3 - 2 * u)
const num = (x: number) => x.toFixed(3).replace(/\.?0+$/, '')

export interface Step {
  k: number
  side: Side
  on: number
  off: number
  next: number // 次の着地（元）
  on2: number // 新しい着地
  off2: number // 新しい離地
}

// 接地を左右の足に分ける。足の動きから見た接地（足裏の点が低いところから 1.5cm 以内）との差も出す
export function footContacts(job: BodyJob, F: Forces): { side: Side[]; nonAlt: number; dOn: number[]; dOff: number[] } {
  const fps = job.fps
  const sole = (s: Side, f: number) => Math.min(job.joints[`heel${s}`][3 * f + 2], job.joints[`toe${s}`][3 * f + 2])
  const side: Side[] = F.contacts.map((c) => {
    const m = Math.min(job.frames - 1, Math.round(((c.on + c.off) / 2) * fps))
    return sole('R', m) < sole('L', m) ? 'R' : 'L'
  })
  const nonAlt = side.slice(1).filter((s, i) => s === side[i]).length
  // 足の動きから見た接地：その足の足裏の低いほうの点が、その足の低いほう 5% の高さ ＋ 1.5cm より下にある間
  const dOn: number[] = []
  const dOff: number[] = []
  for (const s of ['R', 'L'] as Side[]) {
    const h = Array.from({ length: job.frames }, (_, f) => sole(s, f))
    const lo = [...h].sort((a, b) => a - b)[Math.floor(h.length * 0.05)]
    const th = lo + 0.015
    F.contacts.forEach((c, k) => {
      if (side[k] !== s) return
      const m = Math.round(((c.on + c.off) / 2) * fps)
      if (h[m] > th) return
      let a = m
      while (a > 0 && h[a - 1] <= th) a--
      let b = m
      while (b < job.frames - 1 && h[b + 1] <= th) b++
      dOn.push((a / fps - c.on) * 1000)
      dOff.push((b / fps - c.off) * 1000)
    })
  }
  return { side, nonAlt, dOn, dOff }
}

// 重心の上下の振れ幅（1歩ごとの平均、m）：床反力 ÷ 重さ − 重力 を2回積分（1歩ごとに、速さの平均を引いて直線を除く）
function comRange(fz: ArrayLike<number>, rate: number, mass: number, steps: { a: number; b: number }[]): number {
  const r: number[] = []
  for (const { a, b } of steps) {
    const i0 = Math.round(a * rate)
    const i1 = Math.round(b * rate)
    const n = i1 - i0
    if (n < 10) continue
    const v = new Array<number>(n + 1).fill(0)
    for (let i = 1; i <= n; i++) v[i] = v[i - 1] + ((fz[i0 + i - 1] + fz[i0 + i]) / 2 / mass - G) / rate
    const vm = v.reduce((s, x) => s + x, 0) / v.length
    let z = 0
    let lo = 0
    let hi = 0
    for (let i = 1; i <= n; i++) {
      z += (v[i - 1] + v[i] - 2 * vm) / 2 / rate
      lo = Math.min(lo, z)
      hi = Math.max(hi, z)
    }
    r.push(hi - lo)
  }
  return r.reduce((s, x) => s + x, 0) / r.length
}

export interface FormOut {
  spec: FormSpec
  job: BodyJob // body.py に渡す（ik のかたち）
  F: Forces // 新しい床反力（④ の正解に使う）
  steps: Step[]
  hDrop: number // 腰の平均の高さを下げた量（m、負が下げ）
  scaleTc: number // 接地の時間の平均の倍
  checks: {
    meanFzBw: number // 新しい床反力の上下の平均 ÷ 体重（1 になるはず）
    driftMs2: number // 骨盤の変わりぶんに残った一定の加速度（m/s²、上下・前後の大きいほう。0 に近いはず）
    wanderMs2: number // ゆっくりした流れ（0.3Hz より遅い）として引いたぶんの加速度のいちばん大きいもの（m/s²）
    comRangeCm: [number, number] // 重心の上下の振れ幅（元・新、cm）
    slipCm: [number, number] // 接地中の足裏の点（かかと・つま先の付け根）がベルトに対して動いた幅（元・新、cm。1歩ごとの真ん中）
    reach: [number, number] // 股関節〜足首 ÷ 脚の長さ：元の 99.5%（全部のコマ）・新のいちばん大きい
    tc: [number, number] // 接地の時間（元・新、ms、真ん中）
    tf: [number, number] // 空中の時間（元・新、ms、真ん中）
    brake: [number, number] // ブレーキ（着地で落ちた速さ、m/s、真ん中）
    sideNonAlt: number
    footDOn: number // 足の動きから見た着地 − 床反力の着地（ms、真ん中）
    footDOff: number
    span: [number, number] // 作り変えた範囲（秒）。④ ではこの中の窓だけ使う
  }
}

export function makeForm(body: BodyData, F0: Forces, spec: FormSpec, speed: number): FormOut {
  const job0 = body.job
  const fps = job0.fps
  const N = job0.frames
  const rate = F0.rate
  const mass = F0.bw / G
  const v = speed
  const legLen = (() => {
    let s = 0
    for (let f = 0; f < N; f++)
      for (const sd of ['R', 'L'] as Side[]) {
        const h = job0.joints[`hip${sd}`]
        const k = job0.joints[`knee${sd}`]
        const a = job0.joints[`ankle${sd}`]
        s += Math.hypot(k[3 * f] - h[3 * f], k[3 * f + 1] - h[3 * f + 1], k[3 * f + 2] - h[3 * f + 2]) + Math.hypot(a[3 * f] - k[3 * f], a[3 * f + 1] - k[3 * f + 1], a[3 * f + 2] - k[3 * f + 2])
      }
    return s / (2 * N)
  })()
  const fc = footContacts(job0, F0)
  const C = F0.contacts
  const K = C.length
  // 作り変える歩：最初と最後の接地は元のまま（データの端の、途中から始まる接地とつなぐため）
  const mod = (k: number) => k >= 1 && k <= K - 2
  const T = (k: number) => (k + 1 < K ? C[k + 1].on - C[k].on : C[k].on - C[k - 1].on)

  // 接地の新しい時間
  const tcNew = (k: number, a: number): number => {
    const tc = C[k].off - C[k].on
    const Tk = T(k)
    const tf = Math.max(0.005, Tk - tc)
    if (spec.kind === 'sit') {
      const P = (Math.PI * tf) / (2 * tc)
      return (Math.PI * Tk) / (2 * P * spec.level + Math.PI)
    }
    if (spec.kind === 'bounce') return tc * a
    if (spec.kind === 'over') return Math.min(Tk - 0.005, tc + (spec.level * legLen) / v)
    return tc
  }
  // すそ込みの接地（上下の力が 5N を超えている間。前後の接地のすそとは重ならない）
  const ext: [number, number][] = C.map((c, k) => {
    let i = Math.floor(c.on * rate)
    const lo = k > 0 ? Math.ceil(C[k - 1].off * rate) : 0
    while (i > lo && F0.fz[i - 1] > 5) i--
    let j = Math.ceil(c.off * rate)
    const hi = k + 1 < K ? Math.floor(C[k + 1].on * rate) : F0.fz.length - 1
    while (j < hi && F0.fz[j + 1] > 5) j++
    return [i / rate, j / rate]
  })
  const build = (a: number) => {
    const steps: Step[] = C.map((c, k) => {
      if (!mod(k)) return { k, side: fc.side[k], on: c.on, off: c.off, next: k + 1 < K ? C[k + 1].on : NaN, on2: c.on, off2: c.off }
      const t2 = tcNew(k, a)
      if (spec.kind === 'over') return { k, side: fc.side[k], on: c.on, off: c.off, next: C[k + 1].on, on2: c.off - t2, off2: c.off }
      const m = (c.on + c.off) / 2
      return { k, side: fc.side[k], on: c.on, off: c.off, next: C[k + 1].on, on2: m - t2 / 2, off2: m + t2 / 2 }
    })
    // 空中が短いとき、となりの接地と重ならないよう、すそ込みの接地の間を 4ms 以上残す（両側の接地を同じだけ縮める）
    for (let k = 1; k + 1 < K - 1; k++) {
      const a = steps[k]
      const b = steps[k + 1]
      const ea = a.off2 + (ext[k][1] - a.off) * ((a.off2 - a.on2) / (a.off - a.on))
      const eb = b.on2 - (b.on - ext[k + 1][0]) * ((b.off2 - b.on2) / (b.off - b.on))
      const gap = eb - ea
      if (gap < 0.004) {
        const d = (0.004 - gap) / 2
        a.off2 -= d
        b.on2 += d
      }
    }
    if (spec.kind === 'normal') return { steps, fz: Float64Array.from(F0.fz), fx: Float64Array.from(F0.fap) }
    // 新しい床反力（上下・前後）：時間の伸び縮み w(t)（新しい接地 → 元の接地、新しい空中 → 元の空中）で、F_new(t) ＝ F(w(t)) × w'(t)。
    // 1歩の力積は、変数の置きかえでちょうど元と同じになる（50N より下の、接地の始めと終わりのすそも含めて）。
    // はじめは接地の外を 0 にしていたが、すその力積が毎歩わずかに減り、2回積分した骨盤の位置が 30秒で何 m も流れた
    // 伸び縮みの区切りは、接地を 5N まで広げた「すそ込みの接地」で決める（50N より下のすそを空中の側に入れると、深い腰落ちで空中が 10ms
    // まで縮んだとき、すその力積がつぶれて1歩の力積が最大 13% ずれた）。すそは接地と同じ割合で伸び縮みさせる
    const anchors: [number, number][] = [[0, 0]]
    for (const st of steps) {
      if (!mod(st.k)) continue
      const r2 = (st.off2 - st.on2) / (st.off - st.on)
      const [a0, b0] = ext[st.k]
      anchors.push([st.on2 - (st.on - a0) * r2, a0], [st.off2 + (b0 - st.off) * r2, b0])
    }
    anchors.push([(F0.fz.length - 1) / rate, (F0.fz.length - 1) / rate])
    for (let i = 1; i < anchors.length; i++) if (!(anchors[i][0] > anchors[i - 1][0])) throw new Error(`${spec.key}：床反力の伸び縮みが逆向きになりました`)
    // 新しいコマの値は、元の力の積み上げ（力積の累計）G を使って、そのコマの幅の平均にする：F_new[i] ＝ (G(w(t＋½Δ)) − G(w(t−½Δ))) ÷ Δ。
    // となりのコマと境目を共有するので、どれだけ縮めても、1歩の力積は引き算の打ち消しでちょうど元と同じになる。
    // （はじめは F(w(t)) × w'(t) をコマの時刻で読んでいたが、空中を 10ms まで縮めると読み落としで1歩の力積が 1 割以上ずれた）
    const L = F0.fz.length
    const cum = (x: ArrayLike<number>) => {
      const g = new Float64Array(L)
      for (let i = 1; i < L; i++) g[i] = g[i - 1] + (x[i - 1] + x[i]) / 2 / rate
      return g
    }
    const Gz = cum(F0.fz)
    const Gx = cum(F0.fap)
    let j = 1
    const wAt = (t: number) => {
      if (t <= 0) return t
      while (j < anchors.length - 1 && anchors[j][0] < t) j++
      while (j > 1 && anchors[j - 1][0] > t) j--
      const [t0, w0] = anchors[j - 1]
      const [t1, w1] = anchors[j]
      return w0 + ((w1 - w0) * (t - t0)) / (t1 - t0)
    }
    const Gat = (g: Float64Array, t: number) => lerp(g, Math.min(L - 1, Math.max(0, t * rate)))
    const fz = new Float64Array(L)
    const fx = new Float64Array(L)
    const hw = 0.5 / rate
    for (let i = 0; i < L; i++) {
      const wa = wAt(i / rate - hw)
      const wb = wAt(i / rate + hw)
      fz[i] = (Gat(Gz, wb) - Gat(Gz, wa)) * rate
      fx[i] = (Gat(Gx, wb) - Gat(Gx, wa)) * rate
    }
    return { steps, fz, fx }
  }

  // 弾む：重心の上下の振れ幅が決めた倍になる接地の時間の倍（a）を探す
  const ranges = C.slice(1, K - 2).map((c, i) => ({ a: c.on, b: C[i + 2].on }))
  const range0 = comRange(F0.fz, rate, mass, ranges)
  let a = 1
  if (spec.kind === 'bounce') {
    let lo = 0.4
    let hi = 1
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2
      const r = comRange(build(mid).fz, rate, mass, ranges) / range0
      if (r > spec.level) lo = mid
      else hi = mid
    }
    a = (lo + hi) / 2
  }
  const { steps, fz, fx: fxWarp } = build(a)

  // 足の時間の伸び縮み w(t)（左右ごと）と、接地のずれ c(t)
  const warpOf = (s: Side) => {
    const anchors: [number, number][] = [[0, 0]]
    for (const st of steps) if (st.side === s && mod(st.k)) anchors.push([st.on2, st.on], [st.off2, st.off])
    anchors.push([N / fps + 1, N / fps + 1])
    for (let i = 1; i < anchors.length; i++) if (!(anchors[i][0] > anchors[i - 1][0])) throw new Error(`${spec.key}：足の時間の伸び縮みが逆向きになりました`)
    const w = (t: number) => {
      let i = 1
      while (i < anchors.length - 1 && anchors[i][0] < t) i++
      const [t0, w0] = anchors[i - 1]
      const [t1, w1] = anchors[i]
      return w0 + ((w1 - w0) * (t - t0)) / (t1 - t0)
    }
    const mine = steps.filter((st) => st.side === s && mod(st.k))
    const cOf = (t: number) => {
      for (const st of mine) if (t >= st.on2 && t <= st.off2) return -v * (t - w(t))
      // 振り：前の離地と次の着地のずれをなめらかにつなぐ
      const prev = [...mine].reverse().find((st) => st.off2 < t)
      const next = mine.find((st) => st.on2 > t)
      const cp = prev ? -v * (prev.off2 - prev.off) : 0
      const cn = next ? -v * (next.on2 - next.on) : 0
      if (!prev && !next) return 0
      const t0 = prev ? prev.off2 : next!.on2 - 0.3
      const t1 = next ? next.on2 : prev!.off2 + 0.3
      const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)))
      return (prev ? cp : 0) + ((next ? cn : 0) - (prev ? cp : 0)) * smooth(u)
    }
    return { w, c: cOf }
  }
  const W = { R: warpOf('R'), L: warpOf('L') }

  // 足が前後にずれたぶんの、前後の力（脚に沿った力の向き）。股関節の高さ（床から、平均）
  const H = (() => {
    let s = 0
    for (let f = 0; f < N; f++) s += job0.hjcMid[3 * f + 2]
    return s / N - job0.floorZ
  })()
  const fx = Float64Array.from(fxWarp)
  for (const st of steps) {
    if (!mod(st.k)) continue
    const i0 = Math.ceil(st.on2 * rate)
    const i1 = Math.floor(st.off2 * rate)
    let net0 = 0
    for (let i = Math.ceil(st.on * rate); i <= Math.floor(st.off * rate); i++) net0 += F0.fap[i] / rate
    for (let i = i0; i <= i1; i++) fx[i] += (-fz[i] * W[st.side].c(i / rate)) / H
    // 1歩の前後の力積を元と同じに（前向きのぶんを大きく・小さくする）
    let net = 0
    let pos = 0
    for (let i = i0; i <= i1; i++) {
      net += fx[i] / rate
      if (fx[i] > 0) pos += fx[i] / rate
    }
    const k = pos > 0 ? (net0 - (net - pos)) / pos : 1
    for (let i = i0; i <= i1; i++) if (fx[i] > 0) fx[i] *= k
  }

  // 骨盤の動きの変わりぶん：(新しい力 − 元の力) ÷ 重さ を2回積分。速さの平均は 0、位置は直線を引く（直線は加速度に出ない）
  const drift: number[] = []
  const wander: number[] = []
  const integ = (d: Float64Array) => {
    const n = d.length
    const vv = new Float64Array(n)
    for (let i = 1; i < n; i++) vv[i] = vv[i - 1] + (d[i - 1] + d[i]) / 2 / rate
    const vm = vv.reduce((s, x) => s + x, 0) / n
    const zz = new Float64Array(n)
    for (let i = 1; i < n; i++) zz[i] = zz[i - 1] + (vv[i - 1] + vv[i] - 2 * vm) / 2 / rate
    // 直線を引く
    let sx = 0
    let sy = 0
    let sxx = 0
    let sxy = 0
    for (let i = 0; i < n; i++) {
      sx += i
      sy += zz[i]
      sxx += i * i
      sxy += i * zz[i]
    }
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx)
    const a0 = (sy - b * sx) / n
    for (let i = 0; i < n; i++) zz[i] -= a0 + b * i
    // 残りの流れ：2次の曲線を当てはめた一定の加速度（m/s²）。力積がそろっていれば 0 に近い（確かめに出す）
    let s2 = 0
    let s4 = 0
    const mid = (n - 1) / 2
    for (let i = 0; i < n; i++) {
      const u = ((i - mid) / rate) ** 2
      s2 += u * zz[i]
      s4 += u * u
    }
    // 2次の当てはめ（真ん中を中心にした u² の係数 c）と、その平均を引く
    let su = 0
    for (let i = 0; i < n; i++) su += ((i - mid) / rate) ** 2
    const ubar = su / n
    let cov = 0
    let varu = 0
    for (let i = 0; i < n; i++) {
      const u = ((i - mid) / rate) ** 2 - ubar
      cov += u * zz[i]
      varu += u * u
    }
    const c = cov / varu
    drift.push(Math.abs(2 * c))
    for (let i = 0; i < n; i++) zz[i] -= c * (((i - mid) / rate) ** 2 - ubar)
    void s2
    void s4
    // ゆっくりした流れ（0.3Hz より遅い）を引く。1歩ごとの力積の小さなばらつきが積み重なって、骨盤が数 cm ゆっくりさまよう。
    // 1歩の周期（2.5〜3Hz）よりずっと遅いので、1歩の中の形は変わらない（引いたぶんの加速度は wanderMs2 に出す）
    const slow = butter(Array.from(zz), rate, 0.3)
    let w2 = 0
    for (let i = 1; i + 1 < n; i++) w2 = Math.max(w2, Math.abs((slow[i + 1] - 2 * slow[i] + slow[i - 1]) * rate * rate))
    wander.push(w2)
    for (let i = 0; i < n; i++) zz[i] -= slow[i]
    return zz
  }
  const dz = integ(Float64Array.from(fz, (x, i) => (x - F0.fz[i]) / mass))
  const dx = integ(Float64Array.from(fx, (x, i) => (x - F0.fap[i]) / mass))

  // 新しい関節（足）・骨盤
  // 速くするため、3つの列に分けておく
  const split = (arr: number[]) => [0, 1, 2].map((k) => Float64Array.from({ length: N }, (_, f) => arr[3 * f + k]))
  const atS = (cols: Float64Array[], t: number): V3 => {
    const u = Math.min(N - 1.000001, Math.max(0, t * fps))
    return [lerp(cols[0], u), lerp(cols[1], u), lerp(cols[2], u)]
  }
  const job: BodyJob = JSON.parse(JSON.stringify(job0))
  const joints = job.joints
  const left = job.left
  const bend: Record<Side, number[]> = { R: [], L: [] }
  for (const s of ['R', 'L'] as Side[]) {
    const cols = {
      heel: split(job0.joints[`heel${s}`]), toe: split(job0.joints[`toe${s}`]), ankle: split(job0.joints[`ankle${s}`]),
      knee: split(job0.joints[`knee${s}`]), hip: split(job0.joints[`hip${s}`]),
      foot: split(job0.left[`foot${s}`]), shank: split(job0.left[`shank${s}`]), thigh: split(job0.left[`thigh${s}`]),
    }
    const out = { heel: [] as number[], toe: [] as number[], ankle: [] as number[], foot: [] as number[], shank: [] as number[], thigh: [] as number[] }
    for (let f = 0; f < N; f++) {
      const t = f / fps
      const w = W[s].w(t)
      const c = W[s].c(t)
      for (const k of ['heel', 'toe', 'ankle'] as const) {
        const p = atS(cols[k], w)
        out[k].push(p[0] + c, p[1], p[2])
      }
      for (const k of ['foot', 'shank', 'thigh'] as const) out[k].push(...atS(cols[k], w))
      // 膝の曲がる向き：前は骨盤の前の向き、横は元の膝の、股関節〜足首の線からの横のずれ（時間を伸び縮みした元の形から）。
      // はじめは元の膝の向きをそのまま使ったが、データの脚がほぼまっすぐのコマでは向きが定まらず後ろを向き、体の膝が逆に曲がった（84本で数千コマ、いちばんひどいと 180°）
      const hp = atS(cols.hip, w)
      const kn = atS(cols.knee, w)
      const an = atS(cols.ankle, w)
      const u = [an[0] - hp[0], an[1] - hp[1], an[2] - hp[2]]
      const un = Math.hypot(u[0], u[1], u[2])
      const R = job0.pelvisRot
      const fw = [R[9 * f], R[9 * f + 3], R[9 * f + 6]] // 骨盤の前（1つめの列）
      const lf = [R[9 * f + 1], R[9 * f + 4], R[9 * f + 7]] // 骨盤の左（2つめの列）
      const kv = [kn[0] - hp[0], kn[1] - hp[1], kn[2] - hp[2]]
      const side = kv[0] * lf[0] + kv[1] * lf[1] + kv[2] * lf[2]
      const lat = side - ((an[0] - hp[0]) * lf[0] + (an[1] - hp[1]) * lf[1] + (an[2] - hp[2]) * lf[2]) / 2 // 膝が股関節と足首の真ん中より横にずれたぶん（m）
      const raw = [fw[0] * 0.1 + lf[0] * lat, fw[1] * 0.1 + lf[1] * lat, fw[2] * 0.1 + lf[2] * lat]
      const al = (raw[0] * u[0] + raw[1] * u[1] + raw[2] * u[2]) / (un * un)
      const b = [raw[0] - al * u[0], raw[1] - al * u[1], raw[2] - al * u[2]]
      const bn = Math.hypot(b[0], b[1], b[2]) || 1
      bend[s].push(b[0] / bn, b[1] / bn, b[2] / bn)
    }
    joints[`heel${s}`] = out.heel
    joints[`toe${s}`] = out.toe
    joints[`ankle${s}`] = out.ankle
    left[`foot${s}`] = out.foot
    left[`shank${s}`] = out.shank
    left[`thigh${s}`] = out.thigh
  }
  // 骨盤（と股関節）：前後・上下の変わりぶん（150Hz に読み直す）
  const dzAt = (f: number) => lerp(dz, (f / fps) * rate)
  const dxAt = (f: number) => lerp(dx, (f / fps) * rate)
  // 腰の平均の高さ：股関節〜足首 ÷ 脚の長さ の 99.5%（全部のコマ。接地だけでなく振りも）が、元より大きくならないところまで下げる。
  // （はじめは接地のコマだけで見たが、接地を前後に広げると振りの始め・終わりで足がより後ろ・前にあり、Blender の IK で足首が 10cm 届かなかった）
  const P995 = 0.995
  const allFrames = (): { f: number; s: Side }[] => {
    const o: { f: number; s: Side }[] = []
    const f0 = Math.ceil(steps[1].on2 * fps)
    const f1 = Math.floor(steps[K - 2].off2 * fps)
    for (let f = f0; f <= f1; f++) o.push({ f, s: 'R' }, { f, s: 'L' })
    return o
  }
  const reachOf = (hipArr: Record<Side, number[]>, ank: Record<Side, number[]>, fr: { f: number; s: Side }[], h: number, shift: (f: number) => V3) => {
    const r = fr.map(({ f, s }) => {
      const d = shift(f)
      return Math.hypot(hipArr[s][3 * f] + d[0] - ank[s][3 * f], hipArr[s][3 * f + 1] + d[1] - ank[s][3 * f + 1], hipArr[s][3 * f + 2] + d[2] + h - ank[s][3 * f + 2]) / legLen
    }).sort((x, y) => x - y)
    return r[Math.floor(r.length * P995)]
  }
  // 新しい走りは、いちばん伸びたコマ（全部の 100%）が、元の 99.5%（体の脚の長さの基準）を越えないところまで下げる。
  // （99.5% どうしで比べたら、深い腰落ちで残りの 0.5% のコマが体の脚より遠くなり、足首が最大 83mm 届かなかった）
  const reachMax = (hipArr: Record<Side, number[]>, ank: Record<Side, number[]>, fr: { f: number; s: Side }[], h: number, shift: (f: number) => V3) => {
    let m = 0
    for (const { f, s } of fr) {
      const d = shift(f)
      m = Math.max(m, Math.hypot(hipArr[s][3 * f] + d[0] - ank[s][3 * f], hipArr[s][3 * f + 1] + d[1] - ank[s][3 * f + 1], hipArr[s][3 * f + 2] + d[2] + h - ank[s][3 * f + 2]) / legLen)
    }
    return m
  }
  const hipD = { R: job0.joints.hipR, L: job0.joints.hipL }
  const frs = allFrames()
  const reach0 = reachOf(hipD, { R: job0.joints.ankleR, L: job0.joints.ankleL }, frs, 0, () => [0, 0, 0])
  const newSt = frs
  const ankN = { R: joints.ankleR, L: joints.ankleL }
  const shiftN = (f: number): V3 => [dxAt(f), 0, dzAt(f)]
  let h = 0
  if (spec.kind !== 'normal' && reachMax(hipD, ankN, newSt, 0, shiftN) > reach0) {
    let lo = -0.4
    let hi = 0
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2
      if (reachMax(hipD, ankN, newSt, mid, shiftN) > reach0) hi = mid
      else lo = mid
    }
    h = lo
  }
  const reach1 = reachMax(hipD, ankN, newSt, h, shiftN)
  // 体では作れない走り：腰を 40cm 下げても脚が届かない、または振りの足が股関節に近づきすぎる（太もも・すねの長さの差より近い）。
  // 速い走りの深い腰落ち（RBDS013 の秒速4.5m で、接地 160 → 296ms、ベルトの上を 1.3m）は、ここで作らない
  if (spec.kind !== 'normal' && reach1 > reach0 + 0.005) throw new Error(`体の脚では届かない（腰を ${num(-h * 100)}cm 下げても、脚がいちばん伸びたコマが 股関節〜足首 ÷ 脚の長さ ${num(reach1)}、元の 99.5% は ${num(reach0)}）`)
  {
    let mn = Infinity
    for (const { f, s } of newSt) {
      const d = shiftN(f)
      const hh = hipD[s]
      const aa = ankN[s]
      mn = Math.min(mn, Math.hypot(hh[3 * f] + d[0] - aa[3 * f], hh[3 * f + 1] + d[1] - aa[3 * f + 1], hh[3 * f + 2] + d[2] + h - aa[3 * f + 2]) / legLen)
    }
    if (spec.kind !== 'normal' && mn < 0.15) throw new Error(`振りの足が股関節に近づきすぎる（股関節〜足首 ÷ 脚の長さ ${num(mn)}）`)
  }
  for (let f = 0; f < N; f++) {
    const d = [dxAt(f), 0, dzAt(f) + h]
    for (const arr of [job.hjcMid, joints.hipR, joints.hipL, joints.kneeR, joints.kneeL])
      for (let k = 0; k < 3; k++) arr[3 * f + k] += d[k]
  }
  ;(job as BodyJob & { ik?: boolean; bend?: Record<Side, number[]> }).ik = true
  ;(job as BodyJob & { bend?: Record<Side, number[]> }).bend = bend
  // Blender の体の脚の長さ（太もも＋すね）：元の走りの 股関節〜足首 の 99.5%（全部のコマ）の 1.01 倍。どの走り方でも同じ値（同じ体）。
  // 平均の骨の長さに合わせると、元の走りでも脚が伸びるコマで足首が 1〜2cm 届かなかった（印の皮膚の揺れで、長さがコマごとに数 cm 動くため）
  ;(job as BodyJob & { legRef?: number }).legRef = reach0 * legLen * 1.01

  // 確かめ
  const Fn = forcesFrom(Array.from(fz), Array.from(fx), Array.from(F0.fml), rate)
  Fn.bw = F0.bw
  const span: [number, number] = [steps[2].on2, steps[K - 3].off2]
  let sFz = 0
  let n = 0
  // 新しい着地から新しい着地まで（作り変えた歩の全部）の平均。元の時刻で区切ると、ずらした接地の端が切れる
  for (let i = Math.round(steps[1].on2 * rate); i < Math.round(steps[K - 2].on2 * rate); i++) {
    sFz += fz[i]
    n++
  }
  // 足の滑り：接地中、かかと・つま先の付け根の下の点のうち床から 1.5cm 以内のコマで、(x ＋ v t) の幅
  const slip = (jj: Record<string, number[]>, which: 'old' | 'new') => {
    const r: number[] = []
    for (const st of steps) {
      if (!mod(st.k)) continue
      const [a0, b0] = which === 'old' ? [st.on, st.off] : [st.on2, st.off2]
      let worst = 0
      for (const p of ['heel', 'toe']) {
        const arr = jj[`${p}${st.side}`]
        let lo = Infinity
        let hi = -Infinity
        for (let f = Math.ceil(a0 * fps); f <= Math.floor(b0 * fps) && f < N; f++) {
          if (arr[3 * f + 2] > job0.floorZ + 0.015) continue
          const x = arr[3 * f] + (v * f) / fps
          lo = Math.min(lo, x)
          hi = Math.max(hi, x)
        }
        if (hi > lo) worst = Math.max(worst, hi - lo)
      }
      r.push(worst * 100)
    }
    return r.sort((x, y) => x - y)[r.length >> 1]
  }
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]
  const ms = steps.filter((s) => mod(s.k))
  const brakeOf = (fxa: ArrayLike<number>, which: 'old' | 'new') =>
    med(ms.map((s) => {
      const [a0, b0] = which === 'old' ? [s.on, s.off] : [s.on2, s.off2]
      let J = 0
      let low = 0
      for (let i = Math.round(a0 * rate); i < Math.round(b0 * rate); i++) {
        J += fxa[i] / rate
        low = Math.min(low, J)
      }
      return -low / mass
    }))
  return {
    spec, job, F: Fn, steps, hDrop: h, scaleTc: med(ms.map((s) => (s.off2 - s.on2) / (s.off - s.on))),
    checks: {
      meanFzBw: sFz / n / F0.bw,
      driftMs2: Math.max(...drift),
      wanderMs2: Math.max(...wander),
      comRangeCm: [range0 * 100, comRange(fz, rate, mass, ranges) * 100],
      slipCm: [slip(job0.joints, 'old'), slip(joints, 'new')],
      reach: [reach0, reach1],
      tc: [med(ms.map((s) => (s.off - s.on) * 1000)), med(ms.map((s) => (s.off2 - s.on2) * 1000))],
      tf: [med(ms.map((s) => (s.next - s.off) * 1000)), med(ms.map((s, i) => ((i + 1 < ms.length ? ms[i + 1].on2 : s.next) - s.off2) * 1000))],
      brake: [brakeOf(F0.fap, 'old'), brakeOf(fx, 'new')],
      sideNonAlt: fc.nonAlt,
      footDOn: med(fc.dOn),
      footDOff: med(fc.dOff),
      span,
    },
  }
}
