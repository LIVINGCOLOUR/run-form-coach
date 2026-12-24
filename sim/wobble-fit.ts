// 本物に合わせた揺れ（sim/plan-blender-mount.md の直し④）の道具：仮想のスマホ ＝ 体の点の動き →【伝わり方 H】→ ＋【残り r】→ スマホの雑音
//   H：ばね・ダンパー（sim/wobble.ts）。周波数を SNUG の何倍にするか・減衰・あそびを、本物の周波数ごとの強さに合わせて選ぶ。
//      あとで、ポーチのスマホと仙骨の近くに固く貼ったセンサーを同時に記録したら、記録から出した伝わり方に差し替える（H を渡す形にしてある）
//   r：本物の、自分の 2歩の平均の形（STRIDE_CHUNK ストライドごとの平均）からの残り。3つの足し方：
//      'stride'：1ストライドずつ（100 点にそろえた形）を、仮想の歩に合わせて引き伸ばして足す（着地からの位相を保つ。続いたストライドの並びのまま足す）
//      'spec'：残りの周波数ごとの強さに合わせた雑音（位相はばらばら）
//      'white'：いちばん安い比べ。残りと同じ大きさ（チャンネルごとの二乗平均）の、平均 0 の白い雑音（Zimmermann 2018 の形）
//   どれも「統計で合わせた・基準なし」。本物の残りには、ポーチの揺れ・お腹のやわらかさ・歩ごとの自然なばらつき・スマホの雑音・本人と RBDS の人の違いが全部入る
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Mat } from './phone-data'
import { trackOf, wobblePhone, type Mount, type Track } from './wobble'
import { BACK, NOISE, appSecs, med, q, type AppSec } from './form-phone'
import { SNUG } from './sway-band'
import { AX, FS, NSEG, bandShare, cross, dot, welchAdd, type Feat } from './wobble-lib'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { estimate, resample, stepCuts, type PhoneMeasure } from '../src/modes/phone/signal'

// 合わせた H と残りの書き出し先（本人の記録から作るので、リポジトリの外）
export const FIT_DIR = process.env.FIT_DIR ?? join(homedir(), 'Developer/research-data/blender/wobble-fit')
export const STRIDE_CHUNK = 40 // 残りを出すときの、平均の形をとるストライドの数（約 28 秒。アプリの値の幅の窓 約 22 秒より長く）
const NPT = 100

// ---- 乱数（種で決まる） ----
export function rng(seed: number) {
  let x = (seed >>> 0) || 1
  const u = () => {
    x = (x * 1664525 + 1013904223) >>> 0
    return (x + 0.5) / 4294967296
  }
  const g = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u())
  return { u, g }
}

// ---- 体の向きの 6 チャンネル（上下・前後・左右の加速度〔重力を引く〕、同じ向きの軸まわりの回転）。PHONE.fs に並べ直す ----
export function bodyChans(ms: PhoneMeasure[]): { ch: number[][]; cad: number } | null {
  const e = estimate(ms.slice(0, Math.min(ms.length, 8 * 60)))
  if (!e) return null
  const { acc, gyro } = resample(ms)
  if (!gyro) return null
  const up = e.up
  const fw = e.forward
  const lf = cross(up, fw)
  const g = acc.reduce((s, a) => s + dot(a, up), 0) / acc.length
  return {
    ch: [acc.map((a) => dot(a, up) - g), acc.map((a) => dot(a, fw)), acc.map((a) => dot(a, lf)), gyro.map((w) => dot(w, up)), gyro.map((w) => dot(w, fw)), gyro.map((w) => dot(w, lf))],
    cad: e.cadence,
  }
}
const lerp = (x: number[], u: number) => {
  const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
  return x[i] + (x[i + 1] - x[i]) * (u - i)
}
// ストライド（2歩）ごとの切れ目（PHONE.fs のコマ）
const strideCuts = (vert: number[], cad: number) => stepCuts(vert, FS / (cad / 60)).cuts.filter((_, i) => i % 2 === 0)

// ---- 本物の残り ----
export interface ResidLib {
  blocks: number[][][][] // かたまり（続いたストライド）→ ストライド → チャンネル → 100 点
  rms: number[] // チャンネルごとの残りの二乗平均
  psd: number[][] // チャンネルごとの残りの周波数ごとの強さ（ウェルチ法、PHONE.fs・NSEG）
  n: number // ストライドの数
}
export function residLib(segs: PhoneMeasure[][]): ResidLib {
  const blocks: number[][][][] = []
  const ss = AX.map(() => 0)
  let cnt = 0
  const psd = AX.map(() => ({ p: [] as number[], n: 0 }))
  for (const seg of segs) {
    const b = bodyChans(seg)
    if (!b) continue
    const cuts = strideCuts(b.ch[0], b.cad)
    const strides: number[][][] = []
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i]
      const z = cuts[i + 1]
      strides.push(b.ch.map((x) => Array.from({ length: NPT }, (_, j) => lerp(x, a + ((z - a) * j) / NPT))))
    }
    for (let c = 0; c + 4 <= strides.length; c += STRIDE_CHUNK) {
      const blk = strides.slice(c, c + STRIDE_CHUNK)
      const avg = AX.map((_, k) => Array.from({ length: NPT }, (_, j) => blk.reduce((s, st) => s + st[k][j], 0) / blk.length))
      const res = blk.map((st) => st.map((x, k) => x.map((v, j) => v - avg[k][j])))
      blocks.push(res)
      for (const st of res) for (let k = 0; k < AX.length; k++) for (const v of st[k]) ss[k] += v * v
      cnt += res.length * NPT
      // 周波数の強さ：残りを、そのストライドの長さ（同じ並びの切れ目）に戻してつなぐ
      const lens = blk.map((_, i) => cuts[c + i + 1] - cuts[c + i])
      for (let k = 0; k < AX.length; k++) {
        const x: number[] = []
        res.forEach((st, i) => {
          for (let f = 0; f < lens[i]; f++) x.push(lerp(st[k], (f * NPT) / lens[i]))
        })
        welchAdd(psd[k], x)
      }
    }
  }
  return { blocks, rms: ss.map((s) => Math.sqrt(s / Math.max(1, cnt))), psd: psd.map((p) => p.p.map((v) => v / Math.max(1, p.n))), n: blocks.reduce((s, b) => s + b.length, 0) }
}

// ---- 仮想の値に残りを足す（体の向き → スマホの座標。M はスマホ → 体：体 = M・スマホ。体の座標は x 前・y 左・z 上） ----
export type RKind = 'stride' | 'spec' | 'white'
export function addResid(ms: PhoneMeasure[], M: Mat, lib: ResidLib, kind: RKind, seed: number): PhoneMeasure[] {
  const r = rng(seed)
  const t0 = ms[0].t
  const nT = Math.ceil((ms[ms.length - 1].t - t0) * FS) + 2
  // 体の向きの残りを、PHONE.fs のコマで作る（6 × nT）
  const add: number[][] = AX.map(() => new Array(nT).fill(0))
  if (kind === 'white') {
    for (let k = 0; k < AX.length; k++) for (let i = 0; i < nT; i++) add[k][i] = lib.rms[k] * r.g()
  } else if (kind === 'spec') {
    for (let k = 0; k < AX.length; k++) {
      const P = lib.psd[k]
      const comps = P.map((p, b) => ({ a: Math.sqrt(Math.max(0, p)), f: ((b + r.u() - 0.5) * FS) / NSEG, ph: 2 * Math.PI * r.u() })).filter((c, b) => b > 0 && c.f > 0)
      for (let i = 0; i < nT; i++) {
        const t = i / FS
        let s = 0
        for (const c of comps) s += c.a * Math.cos(2 * Math.PI * c.f * t + c.ph)
        add[k][i] = s
      }
      const rm = Math.sqrt(add[k].reduce((s, v) => s + v * v, 0) / nT)
      if (rm > 0) for (let i = 0; i < nT; i++) add[k][i] *= lib.rms[k] / rm
    }
  } else {
    // 仮想の歩の切れ目（仮想の上下の加速度：体の上の向き M[2]）
    const { acc } = resample(ms)
    const vert = acc.map((a) => a[0] * M[2][0] + a[1] * M[2][1] + a[2] * M[2][2])
    const e = estimate(ms.slice(0, Math.min(ms.length, 8 * 60)))
    const cuts = e ? strideCuts(vert.map((v) => v - 9.8), e.cadence) : []
    let bi = Math.floor(r.u() * lib.blocks.length)
    let si = Math.floor(r.u() * lib.blocks[bi].length)
    for (let c = 0; c + 1 < cuts.length; c++) {
      if (si >= lib.blocks[bi].length) {
        bi = Math.floor(r.u() * lib.blocks.length)
        si = 0
      }
      const st = lib.blocks[bi][si++]
      const a = cuts[c]
      const z = cuts[c + 1]
      for (let i = a; i < z && i < nT; i++) for (let k = 0; k < AX.length; k++) add[k][i] = lerp(st[k], ((i - a) * NPT) / (z - a))
    }
  }
  // 体の向き（上・前・左）→ 体の座標（x 前・y 左・z 上）→ スマホの座標（Mᵀ）
  const dev = (u: number, f: number, l: number) => [0, 1, 2].map((j) => M[0][j] * f + M[1][j] * l + M[2][j] * u)
  return ms.map((m) => {
    const x = (m.t - t0) * FS
    const v = add.map((ch) => lerp(ch, x))
    const da = dev(v[0], v[1], v[2])
    const dg = dev(v[3], v[4], v[5])
    return { ...m, ax: m.ax + da[0], ay: m.ay + da[1], az: m.az + da[2], ...(m.gx !== undefined ? { gx: m.gx + dg[0], gy: m.gy! + dg[1], gz: m.gz! + dg[2] } : {}) }
  })
}

// ---- H：ばね・ダンパーの候補（null はかたく付けた） ----
export interface HSpec { name: string; s: number; z: number; gap: number }
export const mountOfH = (h: HSpec): Mount => ({
  ...SNUG,
  fT: SNUG.fT.map((x) => x * h.s) as [number, number, number],
  fR: SNUG.fR.map((x) => x * h.s) as [number, number, number],
  zT: [h.z, h.z, h.z],
  zR: [h.z, h.z, h.z],
  gapT: [h.gap / 1000, h.gap / 1000, h.gap / 1000],
})
export const H_SNUG: HSpec = { name: 'SNUG（いまのふつうのベルト）', s: 1, z: 0.25, gap: 0 }
export const H_GRID: HSpec[] = [1, 1.5, 2, 3, 5].flatMap((s) => [0.15, 0.25, 0.4, 0.7].flatMap((z) => [0, 1.5, 3].map((gap) => ({ name: `ばね ${s} 倍・減衰 ${z}・あそび ${gap}mm`, s, z, gap }))))
// 体の点の走り（tr は BACK の重み・支点の置き方は phone-wobble.sim.ts と同じ）を、H でスマホの値に
export function phoneOfH(sm: Parameters<typeof trackOf>[0], tile: (t: Track) => Track, h: HSpec | null, M: Mat, seed: number, to: number): PhoneMeasure[] {
  const o = { ...NOISE, seed, to }
  if (!h) return wobblePhone(tile(trackOf(sm, BACK)), { mount: { ...SNUG, lever: [0, 0, 0] } }, M, { ...o, rigid: true }).ms
  const m = mountOfH(h)
  return wobblePhone(tile(trackOf(sm, { ...BACK, off: [-m.lever[0], -m.lever[1], -m.lever[2]] })), { mount: m }, M, o).ms
}

// ---- 確かめの項目（計画書の直し④：結果を見る前に決めた線） ----
export interface Item { name: string; v: number; r: number; ok: boolean }
const medOfArr = (xs: number[]) => med(xs)
export function sigItems(fv: Feat, fr: Feat): Item[] {
  const out: Item[] = []
  for (let k = 0; k < AX.length; k++) {
    const v = medOfArr(fv.rms[k])
    const r = medOfArr(fr.rms[k])
    out.push({ name: `${AX[k]}の大きさの比`, v, r, ok: v / r >= 0.75 && v / r <= 1.33 })
    const bv = bandShare(fv.spec[k].p)
    const br = bandShare(fr.spec[k].p)
    br.forEach((x, b) => {
      if (x * 100 < 5) return
      out.push({ name: `${AX[k]}の帯 ${b + 1} の割合`, v: bv[b] * 100, r: x * 100, ok: Math.abs(bv[b] - x) * 100 <= Math.max(5, 0.3 * x * 100) })
    })
  }
  const hv = medOfArr(fv.hf)
  const hr = medOfArr(fr.hf)
  out.push({ name: 'gyroHf の真ん中の比', v: hv, r: hr, ok: hv / hr >= 0.85 && hv / hr <= 1.18 })
  for (const k of [0, 1, 5]) {
    const v = medOfArr(fv.strideVar[k])
    const r = medOfArr(fr.strideVar[k])
    out.push({ name: `${AX[k]}の1ストライドごとのばらつきの比`, v, r, ok: v / r >= 0.67 && v / r <= 1.5 })
  }
  return out
}
// H を選ぶときの、合わない度合い（項目ごとに、許す幅で割った大きさの二乗の平均）。ストライドのばらつきは r が決めるので入れない
export function misfit(fv: Feat, fr: Feat): number {
  let s = 0
  let n = 0
  for (let k = 0; k < AX.length; k++) {
    const v = medOfArr(fv.rms[k])
    const r = medOfArr(fr.rms[k])
    s += (Math.log(v / r) / Math.log(1.33)) ** 2
    n++
    const bv = bandShare(fv.spec[k].p)
    bandShare(fr.spec[k].p).forEach((x, b) => {
      if (x * 100 < 5) return
      s += ((bv[b] - x) * 100 / Math.max(5, 0.3 * x * 100)) ** 2
      n++
    })
  }
  s += (Math.log(medOfArr(fv.hf) / medOfArr(fr.hf)) / Math.log(1.18)) ** 2
  return s / (n + 1)
}

// ---- 1秒ごとのアプリの値の幅（④ と同じ決め方：続いた1秒の値の 9 秒の真ん中を基準に、窓が重ならないところからの 1秒の値と 7秒の真ん中の変わり） ----
export const WKEYS: { k: string; name: string }[] = [
  { k: 'duty4', name: '接地の割合（腰スマホのモード、4秒の窓）' },
  { k: 'bounce', name: '上下動' },
  { k: 'cad', name: 'ピッチ' },
  { k: 'duty', name: '接地の割合（センサーラン、6秒の窓）' },
  { k: 'peak', name: '上下の加速度の山（センサーラン）' },
]
const BASE_N = 9
const MED_N = 7
export const valOf = (s: AppSec, k: string) => (k === 'duty4' ? s.duty4 : s.v[k as keyof AppSec['v']])
export type WCh = { one: Record<string, number[]>; m7: Record<string, number[]> }
type Keys = readonly { k: string; name: string }[]
export const emptyW = (keys: Keys = WKEYS): WCh => ({ one: Object.fromEntries(keys.map((k) => [k.k, []])), m7: Object.fromEntries(keys.map((k) => [k.k, []])) })
export function addWidths(w: WCh, ms: PhoneMeasure[], keys: Keys = WKEYS) {
  const ss = appSecs(ms, ms[0].t, ms[ms.length - 1].t).filter((s) => s.v.cad !== undefined)
  for (let i = 0; i + BASE_N <= ss.length; i++) {
    const lastEnd = ss[i + BASE_N - 1].end
    const j = ss.findIndex((s) => s.end >= lastEnd + WAIST_SIT.window)
    if (j < 0 || j + MED_N > ss.length) break
    if (ss[j + MED_N - 1].end - ss[i].end > BASE_N + WAIST_SIT.window + MED_N + 2) continue // 途中で途切れたところはまたがない
    for (const k of keys) {
      const bs = ss.slice(i, i + BASE_N).map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
      if (!bs.length) continue
      const b = med(bs)
      if (!b) continue
      const xs = ss.slice(j, j + MED_N).map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
      if (xs.length) w.one[k.k].push(xs[0] / b - 1)
      if (xs.length === MED_N) w.m7[k.k].push(med(xs) / b - 1)
    }
  }
}
// 5% の幅（上の端 − 下の端）
export const widthOf = (xs: number[]) => q(xs, 0.95) - q(xs, 0.05)
export function widthItems(wv: WCh, wr: WCh): Item[] {
  return WKEYS.map((k) => {
    const v = widthOf(wv.m7[k.k])
    const r = widthOf(wr.m7[k.k])
    return { name: `${k.name}の 7秒の真ん中の 5% の幅の比`, v, r, ok: v / r >= 0.67 && v / r <= 1.5 }
  })
}
