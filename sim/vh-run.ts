// 仮想実験の材料（Van Hooren & Meijer 2024 の1本を読む）：骨盤の印4つ・足の印・床反力（2枚の板の合計）と、決めた速さの区間。
// sim/phone-change.sim.ts の loadTrial と同じ切り出し方（そちらは外に出していないので、同じ決まりをここに書く）。使うのは sim/blender-form.sim.ts の「作り方を本物で試す」節
//   ベルトの速さ：1秒ごとに、床に近い（低いほうから 25mm 以内の）足の印が後ろへ動く速さの真ん中を、前後2秒の真ん中でならす。いちばん速いところの 9割以上の真ん中を決めた速さとし、
//   そこから ±3% に入っている、いちばん長い続きを取り、両端を2秒落として、最後の 60 秒を使う
//   床反力：2枚の板の上下・前後の合計を 50Hz の低域のフィルタでならす。上下は接地中に大きいほうを正に。前後は Fy と Fx のうち接地中に大きく振れるほう
import { readC3DFull } from './landing-data'
import type { V3 } from './rbds'
import { butter, forcesFrom, pelvisFromMarkers, type Forces, type PelvisMarker, type PelvisRun } from './phone-data'
import { medianOf } from '../src/modes/phone/sink'

const VHM = ['RASIS', 'LASIS', 'RPSIS', 'LPSIS', 'RLEK', 'LLEK', 'RLM', 'LLM', 'RHEE', 'LHEE', 'RMT2', 'LMT2']
const FORCE_CH = ['Force.Fx1', 'Force.Fy1', 'Force.Fz1', 'Force.Fx2', 'Force.Fy2', 'Force.Fz2']
const PELVIS4: PelvisMarker[] = ['R.ASIS', 'L.ASIS', 'R.PSIS', 'L.PSIS']
// ファイルの座標（Z 上、−Y 前、−X 右、mm）→ RBDS の座標（X 前・Y 上・Z 右、mm）
const toRbds = (p: V3): V3 => [-p[1], p[2], -p[0]]
const okV = (p: V3 | undefined) => !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
const SPAN = 60
const EDGE = 2
const BAND = 0.03
const MARGIN = 2

export interface VhRun {
  belt: number // m/s
  fps: number
  run: PelvisRun // 骨盤（世界：x 前・y 左・z 上、m）
  F: Forces // 床反力（時刻は run と同じ始まり）
  t0: number // 使う区間（秒、run の始まりから）
  t1: number
  mk: (n: string) => V3[] // 足などの印（RBDS の座標、mm。run と同じコマ）
  legLen: number // 脚の長さ（m）：ASIS〜外くるぶし（左右・全部のコマの真ん中）
  hipH: number // 骨盤の高さ（m）：左右の ASIS の真ん中の、床（足の印の低いほう 2%）からの高さの平均
}

export function loadVh(path: string): VhRun | string {
  const c = readC3DFull(path, VHM, FORCE_CH)
  const M: Record<string, V3[]> = {}
  for (const n of VHM) {
    const p = c.point(n)
    if (!p) return `${n} がない`
    M[n] = p.map(toRbds)
  }
  const fps = c.rate
  const per = Math.round(c.analogRate / fps)
  const feet = ['RHEE', 'LHEE', 'RMT2', 'LMT2']
  const hs = feet.flatMap((n) => M[n].map((p) => p[1])).filter(Number.isFinite).sort((a, b) => a - b)
  const floor = hs[Math.floor(hs.length * 0.02)]
  const secs = Math.floor(c.frames / fps)
  const belt: number[] = []
  for (let s = 0; s < secs; s++) {
    const v: number[] = []
    for (let f = s * fps + 1; f < Math.min(c.frames - 1, (s + 1) * fps); f++)
      for (const n of feet) {
        const a = M[n][f - 1]
        const b = M[n][f + 1]
        if (okV(a) && okV(b) && M[n][f][1] - floor < 25) v.push(((a[0] - b[0]) / 1000) * (fps / 2))
      }
    belt.push(v.length >= 10 ? medianOf(v) : NaN)
  }
  const beltS = belt.map((_, s) => medianOf(belt.slice(Math.max(0, s - 2), s + 3)))
  const top = medianOf(beltS.filter((v) => Number.isFinite(v)).sort((a, b) => b - a).slice(0, 10))
  const plateau = medianOf(beltS.filter((v) => v >= 0.9 * top))
  let best = [0, 0]
  for (let s = 0, st = -1; s <= secs; s++) {
    const ok = s < secs && Math.abs(beltS[s] - plateau) <= BAND * plateau
    if (ok && st < 0) st = s
    if (!ok && st >= 0) {
      if (s - st > best[1] - best[0]) best = [st, s]
      st = -1
    }
  }
  const s1 = best[1] - EDGE
  const s0 = Math.max(best[0] + EDGE, s1 - SPAN)
  if (s1 - s0 < 30) return `決めた速さの区間が ${best[1] - best[0]} 秒しかない`
  const f0 = Math.max(0, (s0 - MARGIN) * fps)
  const f1 = Math.min(c.frames, (s1 + MARGIN) * fps)
  const cut = (n: string) => M[n].slice(f0, f1)
  let run: PelvisRun
  try {
    run = pelvisFromMarkers({ 'R.ASIS': cut('RASIS'), 'L.ASIS': cut('LASIS'), 'R.PSIS': cut('RPSIS'), 'L.PSIS': cut('LPSIS') }, fps, PELVIS4)
  } catch (err) {
    return (err as Error).message
  }
  const a0 = f0 * per
  const a1 = f1 * per
  const ch = (n: string) => {
    const x = c.analog(n)
    if (!x) throw new Error(`${n} がない`)
    return Array.from(x.slice(a0, a1))
  }
  const sum = (p: string, q: string) => {
    const x = ch(p)
    const y = ch(q)
    return butter(x.map((v, i) => v + y[i]), c.analogRate, 50)
  }
  let fz = sum('Force.Fz1', 'Force.Fz2')
  const big = [...fz].sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, Math.max(1, Math.floor(fz.length * 0.05)))
  if (mean(big) < 0) fz = fz.map((x) => -x)
  const fy = sum('Force.Fy1', 'Force.Fy2')
  const fxx = sum('Force.Fx1', 'Force.Fx2')
  const rmsOn = (x: number[]) => Math.sqrt(mean(x.filter((_, i) => fz[i] > 200).map((v) => v * v)))
  const [ap, ml] = rmsOn(fy) >= rmsOn(fxx) ? [fy, fxx] : [fxx, fy]
  const F = forcesFrom(fz, ap, ml, c.analogRate)
  const legs: number[] = []
  for (const s of ['R', 'L'])
    for (let f = 0; f < f1 - f0; f++) {
      const a = cut(`${s}ASIS`)[f]
      const b = cut(`${s}LM`)[f]
      if (okV(a) && okV(b)) legs.push(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 1000)
    }
  const hips: number[] = []
  for (let f = 0; f < f1 - f0; f++) {
    const a = cut('RASIS')[f]
    const b = cut('LASIS')[f]
    if (okV(a) && okV(b)) hips.push(((a[1] + b[1]) / 2 - floor) / 1000)
  }
  return { belt: medianOf(belt.slice(s0, s1)), fps, run, F, t0: s0 - f0 / fps, t1: s1 - f0 / fps, mk: cut, legLen: medianOf(legs), hipH: mean(hips) }
}
