// 腰のスマホの信号の特徴（周波数ごとの強さ・1ストライドごとのばらつき・gyroHf）と、本物の記録のふつうの走りの読み方。
// sim/wobble-real.sim.ts（本物と仮想の比べ）と sim/wobble-fit.sim.ts（本物に合わせた揺れ）が使う
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { RUNNING } from '../src/core/params'
import { currentPhoneLog, currentSensorWaist } from '../src/modes/phone/axes'
import { mountFeatures } from '../src/modes/phone/mount'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, resample, stepCuts, type PhoneMeasure, type Vec3 } from '../src/modes/phone/signal'

export const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
export const FS = PHONE.fs
export const NSEG = 256 // ウェルチ法の1区切り（PHONE.fs で約5秒）
export const BANDS: [number, number][] = [[0.5, 4], [4, 8], [8, 12], [12, 16], [16, 20], [20, FS / 2]]
export const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')
export const med = (xs: number[]) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

// ---- 周波数の強さ（ウェルチ法：ハン窓、半分ずつ重ねる） ----
export function fftPow(x: number[]): number[] {
  const n = x.length
  const re = x.slice()
  const im = new Array(n).fill(0)
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k)
        const s = Math.sin(a * k)
        const ur = re[i + k]
        const ui = im[i + k]
        const vr = re[i + k + len / 2] * c - im[i + k + len / 2] * s
        const vi = re[i + k + len / 2] * s + im[i + k + len / 2] * c
        re[i + k] = ur + vr
        im[i + k] = ui + vi
        re[i + k + len / 2] = ur - vr
        im[i + k + len / 2] = ui - vi
      }
  }
  return Array.from({ length: n / 2 + 1 }, (_, k) => re[k] * re[k] + im[k] * im[k])
}
// 区切りごとの強さを足していく（平均を引き、ハン窓）。acc[k]：周波数 k × FS / NSEG
export function welchAdd(acc: { p: number[]; n: number }, x: number[]) {
  const w = Array.from({ length: NSEG }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (NSEG - 1)))
  for (let s = 0; s + NSEG <= x.length; s += NSEG / 2) {
    const seg = x.slice(s, s + NSEG)
    const m = seg.reduce((a, b) => a + b, 0) / NSEG
    const p = fftPow(seg.map((v, i) => (v - m) * w[i]))
    for (let k = 0; k < p.length; k++) acc.p[k] = (acc.p[k] ?? 0) + p[k]
    acc.n++
  }
}
export const bandShare = (p: number[]) => {
  const tot = p.reduce((a, b, k) => a + (k * FS / NSEG >= 0.5 ? b : 0), 0)
  return BANDS.map(([a, b]) => p.reduce((s, v, k) => s + (k * FS / NSEG >= a && k * FS / NSEG < b ? v : 0), 0) / tot)
}

// ---- 1本の信号の特徴 ----
export const AX = ['上下の加速度', '前後の加速度', '左右の加速度', '上下の軸まわりの回転', '前後の軸まわりの回転', '左右の軸まわりの回転'] as const
export interface Feat {
  spec: { p: number[]; n: number }[] // 6つの向きの強さ
  rms: number[][] // 区切りごとの二乗平均（m/s²・rad/s）
  strideVar: number[][] // 1歩の平均の形からのずれの割合（ずれの分散 ÷ 全体の分散）
  hf: number[] // gyroHf（4秒ごと）
}
export const newFeat = (): Feat => ({ spec: AX.map(() => ({ p: [], n: 0 })), rms: AX.map(() => []), strideVar: AX.map(() => []), hf: [] })
// 続いた生の値（ふつうの走り）を、体の向きに直して特徴を足す
export function addSeg(f: Feat, ms: PhoneMeasure[]) {
  if (ms.length < 3 || ms[ms.length - 1].t - ms[0].t < NSEG / FS + 1) return
  const e = estimate(ms.slice(0, Math.min(ms.length, Math.round(8 * 60))))
  if (!e) return
  const { acc, gyro } = resample(ms)
  const up = e.up
  const fw = e.forward
  const lf = cross(up, fw)
  const g = acc.reduce((s, a) => s + dot(a, up), 0) / acc.length
  const chans: number[][] = [acc.map((a) => dot(a, up) - g), acc.map((a) => dot(a, fw)), acc.map((a) => dot(a, lf))]
  if (gyro) chans.push(gyro.map((w) => dot(w, up)), gyro.map((w) => dot(w, fw)), gyro.map((w) => dot(w, lf)))
  chans.forEach((x, i) => {
    welchAdd(f.spec[i], x)
    const m = x.reduce((a, b) => a + b, 0) / x.length
    f.rms[i].push(Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length))
  })
  // 1ストライド（2歩）の形：上下の加速度で1歩を切り（アプリの stepCuts）、2歩ずつ（左右がそろう）を 100 点にそろえた平均の形からのずれ
  const { cuts } = stepCuts(chans[0], FS / (e.cadence / 60))
  if (cuts.length > 8) {
    chans.forEach((x, i) => {
      const steps: number[][] = []
      for (let c = 0; c + 2 < cuts.length; c += 2) {
        const a = cuts[c]
        const b = cuts[c + 2]
        steps.push(Array.from({ length: 100 }, (_, j) => {
          const u = a + ((b - a) * j) / 100
          const k = Math.min(x.length - 2, Math.floor(u))
          return x[k] + (x[k + 1] - x[k]) * (u - k)
        }))
      }
      const avg = Array.from({ length: 100 }, (_, j) => steps.reduce((s, st) => s + st[j], 0) / steps.length)
      const all = steps.flat()
      const m = all.reduce((a, b) => a + b, 0) / all.length
      const tot = all.reduce((s, v) => s + (v - m) ** 2, 0)
      const res = steps.reduce((s, st) => s + st.reduce((q, v, j) => q + (v - avg[j]) ** 2, 0), 0)
      f.strideVar[i].push(res / tot)
    })
  }
  for (let s = 0; s + 4 <= ms[ms.length - 1].t - ms[0].t; s += 4) {
    const w = ms.filter((m) => m.t >= ms[0].t + s && m.t < ms[0].t + s + 4)
    const x = mountFeatures(w, e.cadence / 60)
    if (x?.gyroHf !== undefined) f.hf.push(x.gyroHf)
  }
}

// ---- 本物：ふつうの区間の、続いた生の値 ----
export type Span = { a: number; b: number; kind: string }
export const SPANS: Span[] = readdirSync(RUNS).filter((x) => /^drill-.*\.json$/.test(x)).flatMap((f) =>
  (JSON.parse(readFileSync(join(RUNS, f), 'utf8')).sections as { kind: string; start: number; end: number | null }[]).filter((s) => s.end !== null).map((s) => ({ a: s.start, b: s.end!, kind: s.kind })))
export const isNormal = (ms: number) => SPANS.filter((s) => ms >= s.a && ms <= s.b).every((s) => s.kind === 'normal')
export interface RealRun { label: string; where: string; device: string; ms: PhoneMeasure[]; toEpoch: (t: number) => number }
export const REAL: { file: string; label: string; where: string; device: string }[] = [
  { file: 'rfc-phone-20261019-1525_phone-log-1792391117821.json', label: '10-19 Huawei', where: 'トレッドミル', device: 'Huawei（ウェブ）' },
  { file: 'rfc-phone-20261109-2046_phone-log-1794224760667.json', label: '11-09 iPhone', where: 'トレッドミル', device: 'iPhone（Bluefy）' },
  { file: 'rfc-phone-20261126-1024_phone-log-1795656273091.json', label: '11-26 iPhone', where: '外', device: 'iPhone（Bluefy）' },
  { file: 'rfc-sensor-20261114-1853_sensor-log-1794650017100.json', label: '11-14 iPhone（センサーラン）', where: '外', device: 'iPhone（Bluefy）' },
  { file: 'rfc-phone-20261203-1753_phone-log-1796287989655.json', label: '12-03 1753 iPhone', where: '外', device: 'iPhone（アプリ）' },
  { file: 'rfc-phone-20261203-1809_phone-log-1796288999485.json', label: '12-03 1809 iPhone（アプリが「ゆるい」）', where: '外', device: 'iPhone（アプリ）' },
]
export function loadReal(x: (typeof REAL)[number]): RealRun | null {
  const p = join(RUNS, x.file)
  if (!existsSync(p)) return null
  const L = JSON.parse(readFileSync(p, 'utf8')).log
  let rows: (number | null)[][]
  let cols: readonly string[]
  if (x.file.startsWith('rfc-phone-')) {
    const log = currentPhoneLog(L)
    rows = log.rows
    cols = log.columns
  } else {
    const { sensors } = currentSensorWaist(L.sensors, L.events)
    rows = sensors.waistRaw!
    cols = sensors.waistRawCols!
  }
  const ix = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  const ms = rows.filter((r) => ix.slice(0, 4).every((i) => typeof r[i] === 'number')).map((r) => ({
    t: r[ix[0]] as number, ax: r[ix[1]] as number, ay: r[ix[2]] as number, az: r[ix[3]] as number,
    ...(typeof r[ix[4]] === 'number' ? { gx: r[ix[4]] as number, gy: r[ix[5]] as number, gz: r[ix[6]] as number } : {}),
  }))
  return { ...x, ms, toEpoch: (t: number) => L.clock.epochMs + (t * 1000 - L.clock.perfMs) }
}
// 走っていて（estimate）、走った秒が 180 秒より後で、ふつうの区間の秒が、続いて 12 秒以上あるところ
export function realSegments(r: RealRun): { segs: PhoneMeasure[][]; sec: number; cadence: number[] } {
  const ms = r.ms
  const ok: number[] = []
  const cad: number[] = []
  let run = 0
  let a = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (ms[a].t < end - PHONE.window) a++
    let b = a
    while (b < ms.length && ms[b].t <= end) b++
    const e = estimate(ms.slice(a, b))
    if (!isRunning(e, RUNNING.runSpm)) continue
    run++
    if (run > 180 && isNormal(r.toEpoch(end))) {
      ok.push(end)
      cad.push(e!.cadence)
    }
  }
  const segs: PhoneMeasure[][] = []
  let s0 = 0
  for (let i = 1; i <= ok.length; i++) {
    if (i < ok.length && ok[i] - ok[i - 1] <= 1.01) continue
    const t0 = ok[s0] - 1
    const t1 = ok[i - 1]
    if (t1 - t0 >= 12) segs.push(ms.filter((m) => m.t > t0 && m.t <= t1))
    s0 = i
  }
  return { segs, sec: ok.length, cadence: cad }
}

