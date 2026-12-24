// バース大学の走りのデータ（Carter ら 2024、doi 10.15125/BATH-01341、CC BY 4.0）を、アプリの値の形（PhoneMeasure）と床の力（Forces）に直す。
//   元のファイルから使うところだけを取り出すのは scripts/bath-extract.mjs。使うのは sim/phone-bath.sim.ts。先に決めたことは sim/plan-phone-bath.md
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { butter, forcesFrom, type Forces } from './phone-data'

export const BATH_DIR = process.env.BATH_DIR ?? join(homedir(), 'Developer/research-data/bath')
const G = 9.80665
const MISSING = -32768

export type Grade = 'flat' | 'uphill' | 'downhill'
export type Pace = 'slow' | 'norm' | 'fast' | 'fixed'
export interface Person { id: string; female: boolean; normKmh: number; massKg: number; heightCm: number; age: number }
export interface BathRun {
  id: string
  grade: Grade
  pace: Pace
  seconds: number // 使う長さ（センサーが止まった走りは、止まったところまで）
  cut: boolean // センサーが途中で止まって、そこで切ったか
  hz: number // 腰のセンサーと床の力の、1秒のコマ数
  imu: number[][] // 加速度 3本（m/s²、重力を含む）・角速度 3本（rad/s）。抜けは直線でつないである
  missing: number // 抜けていたコマの割合
  force: Forces
  pelvis: { hz: number; z: number[] } // 骨盤の印4つの高さの平均（m）。1つでも見えないコマは NaN
}

// 参加者の表（番号・性別・楽なペース・体重・身長・年齢）
export function people(): Person[] {
  const rows = readFileSync(join(BATH_DIR, 'dl/doc/Participant_Info.csv'), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1)
  return rows.map((r) => {
    const [id, sex, v, m, h, a] = r.split(',')
    return { id, female: sex === 'Female', normKmh: Number(v), massKg: Number(m), heightCm: Number(h), age: Number(a) }
  })
}

// 10人の選び方（計画の 2）：男女それぞれ、楽なペースの遅い順（同じなら番号の順）に並べて 3・8・13・18・23 番目
export const PICK = [3, 8, 13, 18, 23]
export function picked(ps: Person[]): string[] {
  const of = (female: boolean) => ps.filter((p) => p.female === female).sort((a, b) => a.normKmh - b.normKmh || a.id.localeCompare(b.id))
  return [true, false].flatMap((f) => PICK.map((k) => of(f)[k - 1].id))
}

const ints = (b64: string) => {
  const b = Buffer.from(b64, 'base64')
  return new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2)
}
// センサーの値が止まったところ：6本とも同じ値が HELD 秒より長く続くコマ（0 の抜けも、同じ値のまま動かないものも）
export const HELD = 0.1
export const CUT = 0.5 // これより長く止まったら、走りをそこで切る（秒）
function heldRuns(xs: Int16Array[], hz: number): [number, number][] {
  const out: [number, number][] = []
  const same = (i: number) => xs.every((x) => x[i] === x[i - 1])
  for (let i = 1; i < xs[0].length; i++) {
    if (!same(i)) continue
    const from = i - 1
    while (i < xs[0].length && same(i)) i++
    if (i - from > HELD * hz) out.push([from, i])
  }
  return out
}
// 抜けたコマ（6本とも 0、または止まったところ）を、前後の値の直線でつなぐ
function fillGaps(xs: Int16Array[], unit: number[], held: [number, number][]): { v: number[][]; missing: number } {
  const n = xs[0].length
  const bad = Array.from({ length: n }, (_, i) => xs.every((x) => x[i] === 0) || xs.some((x) => x[i] === MISSING))
  for (const [from, to] of held) bad.fill(true, from, to)
  const v = xs.map((x, k) => Array.from(x, (a) => a * unit[k]))
  for (let i = 0; i < n; i++) {
    if (!bad[i]) continue
    let j = i
    while (j < n && bad[j]) j++
    for (let k = 0; k < v.length; k++) {
      const a = i > 0 ? v[k][i - 1] : v[k][Math.min(j, n - 1)]
      const b = j < n ? v[k][j] : a
      for (let q = i; q < j; q++) v[k][q] = a + ((b - a) * (q - i + 1)) / (j - i + 1)
    }
    i = j
  }
  return { v, missing: bad.filter(Boolean).length / n }
}
export const runFiles = (id: string) => (existsSync(join(BATH_DIR, 'runs')) ? readdirSync(join(BATH_DIR, 'runs')) : []).filter((f) => f.startsWith(`${id}_`) && f.endsWith('.json.gz')).sort()

// whole：腰のセンサーが止まっても切らない（床の力だけを見るとき）
// 床の力の 0 のずれ（足が離れている間の値。0〜8N）は直さない。50N の線にも体重にも小さいため。低いほうの2割を 0 とみなす直し方は、
// 足が離れている時間がほとんどない人（P027・P037）で、体重を 4〜9kg 軽く見積もった（2026-12-24 に外した。ピッチと接地の割合は変わらなかった）
export function loadBath(file: string, whole = false): BathRun {
  const m = /^(P\d+)_(flat|uphill|downhill)run_(slow|norm|fast|fixed)_/.exec(file)
  if (!m) throw new Error(`名前が読めない：${file}`)
  const o = JSON.parse(gunzipSync(readFileSync(join(BATH_DIR, 'runs', file))).toString('utf8'))
  const s = o.sacrum
  const acc = o.imuUnits.acc * G
  const gyro = (o.imuUnits.gyro * Math.PI) / 180
  const all = [s.accx, s.accy, s.accz, s.gyrox, s.gyroy, s.gyroz].map(ints)
  // 長く止まったところ（0 が続くだけの抜けは切らず、割合で見る）で、走りを切る
  const held = heldRuns(all, o.imuHz)
  const stop = whole ? undefined : held.find(([from, to]) => to - from > CUT * o.imuHz && all.some((x) => x[from] !== 0))
  const seconds = stop ? Math.floor(stop[0] / o.imuHz) : o.seconds
  const cut = <T extends { slice(a: number, b: number): T }>(x: T, hz: number) => x.slice(0, Math.round(seconds * hz))
  const { v, missing } = fillGaps(all.map((x) => cut(x, o.imuHz)), [acc, acc, acc, gyro, gyro, gyro], held)
  const f = (k: 'x' | 'y' | 'z', sign: number) => Array.from(cut(ints(o.force[k]), o.forceHz), (a) => a * o.forceUnit * sign)
  const pts = ['RASIS', 'LASIS', 'RPSIS', 'LPSIS'].map((k) => cut(ints(o.points[k]), 3 * o.pointHz))
  const z = Array.from({ length: pts[0].length / 3 }, (_, i) => (pts.some((p) => p[i * 3 + 2] === MISSING) ? NaN : (pts.reduce((a, p) => a + p[i * 3 + 2], 0) * o.pointUnit) / 4000))
  return {
    id: m[1], grade: m[2] as Grade, pace: m[3] as Pace, seconds, cut: stop !== undefined, hz: o.imuHz, imu: v, missing,
    force: forcesFrom(f('z', -1), f('y', 1), f('x', 1), o.forceHz), pelvis: { hz: o.pointHz, z },
  }
}

// 腰のセンサーの値を、iPhone の値の形（毎秒 fs 回）にする。fc：先にかける低域フィルタ（Hz。null ならならさない）
export function toPhone(run: BathRun, fc: number | null, fs = 60): PhoneMeasure[] {
  const v = fc === null ? run.imu : run.imu.map((x) => butter(x, run.hz, fc))
  const out: PhoneMeasure[] = []
  const last = v[0].length - 1
  for (let k = 0; (k / fs) * run.hz <= last - 1; k++) {
    const u = (k / fs) * run.hz
    const i = Math.floor(u)
    const [ax, ay, az, gx, gy, gz] = v.map((x) => x[i] + (x[i + 1] - x[i]) * (u - i))
    out.push({ t: k / fs, ax, ay, az, gx, gy, gz })
  }
  return out
}

// 1本の走り。lands：足が着いた時刻（秒）
export interface Piece { ms: PhoneMeasure[]; lands: number[] }
export const piece = (r: BathRun, fc: number | null): Piece => ({ ms: toPhone(r, fc), lands: r.force.contacts.map((c) => c.on) })
// 走り a のあとに、走り b の skip 秒よりあとをつなぐ。つなぎ目は、a の最後の着地と、b の着地を重ねる。at：つないだ時刻（秒）
export function join2(a: Piece, b: Piece, skip = 1): Piece & { at: number } {
  const at = a.lands[a.lands.length - 1]
  const from = b.lands.find((t) => t > skip)!
  const shift = (t: number) => t - from + at
  return {
    at,
    ms: [...a.ms.filter((m) => m.t < at), ...b.ms.filter((m) => m.t >= from).map((m) => ({ ...m, t: shift(m.t) }))],
    lands: [...a.lands.filter((t) => t < at), ...b.lands.filter((t) => t >= from).map(shift)],
  }
}
