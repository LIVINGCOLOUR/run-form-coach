// 「胸のセンサーなしでいけるか」の仮想実験で共通に使う道具（sim/no-chest-runs.sim.ts・sim/no-chest-headwaist.sim.ts）。
//   記録を読む（センサーラン・カメラ版・Mac のテスト。区間は Mac の声の指示を、その記録の時計に直す）、
//   アプリの道そのままの流し直し（ble.ts の受け口 → session.ts の SensorSession。胸あり・胸なし）、
//   区間の切り方（直前のふつう・作りものの区間）と、区間の値。
// 記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）、Mac のテストの記録は RFC_MAC_DIR（既定 hardware/sensor/records）
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Level } from '../src/core/level'
import type { RunLog, SensorLog } from '../src/core/types'
import { sensors } from '../src/modes/sensor/ble'
import { MotionGate } from '../src/modes/sensor/gate'
import { decodeBlock } from '../src/modes/sensor/log'
import { POSE, SLOTS, STILL } from '../src/modes/sensor/params'
import type { Packet } from '../src/modes/sensor/parse'
import { SEC_COLS, SensorSession } from '../src/modes/sensor/session'
import { WaistPhone } from '../src/modes/sensor/waist'
import { currentPhoneLog, currentSensorWaist } from '../src/modes/phone/axes'
// @ts-expect-error 型のない .mjs（scripts/sensor-camera.test.ts と同じく読む）
import { cameraRows, decodeNodes } from '../scripts/sensor-camera.mjs'
// @ts-expect-error 型のない .mjs
import { clockOffset, findAccJump } from '../scripts/treadmill/merge.mjs'

export const DIR = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
export const MAC_DIR = process.env.RFC_MAC_DIR ?? 'hardware/sensor/records'
export type V3 = [number, number, number]
export type Smp = { tt: number; a: V3; g: V3 }
export type Kind = 'normal' | 'gap' | 'hunch' | 'head' | 'open' | 'sit' | 'bouncy' | 'over' | 'lean' | 'down' | 'other'
// 区間（秒は、その記録の時計）。announce：案内を言い始めた時刻、start：言い終えた（崩し始める）時刻
// key：区間の key（記録の印や Mac の区間の key）。猫背の2種類（hunchEyes・hunchDown）は kind がどちらも hunch なので、key で分ける
export type Section = { kind: Kind; name: string; announce: number; start: number; end: number; key?: string }
export type Call = { t: number; do: 'stand' | 'a' | 'b' | 'cal'; cam?: { trunk: number; head: number } | null }
export type Cam = { trunk: number; head: number }

export interface Run {
  id: string
  label: string
  nodes: Record<string, Smp[]> // 場所 → 値（時刻順。t はその記録の時計の秒）
  dup: Record<string, number> // 場所 → 同じ値をくり返す回数（25Hz は 4、50Hz・100Hz は 1）
  sections: Section[]
  running: (t: number) => boolean
  calls: Call[]
  cam: ((t: number) => Cam | null) | null
  belt?: number
  level?: Level
  waistDir: { t: number; g: V3 }[] // 腰のスマホの重力の向き（1秒ごと、または生の値）
  waistRaw: { t: number; a: V3; w: V3 }[] // 腰のスマホの生の値（腰落ちの計算に通す。A7 だけ）
  camHunch: number[] // カメラが「背中が丸まっています」と言った t（記録の声）
  recRun: { t: number; run: boolean }[] // 記録の「走っている」（1秒ごと。見分けの確かめ用）
  recorded: { chest: number[]; head: number[] } // 走ったときに出た知らせ（events）
  poseDegs: { chest: (number | null)[]; head: (number | null)[]; waist: number | null }
  t0: number
  t1: number
  // ふつうの区間として数えるのは、この t まで（胸のセンサーが外れ始めた記録。そのあとは、ふつうの走りではない）
  validUntil?: number
  notes: string[]
}

export const DEG = 180 / Math.PI
export const norm = (v: V3): V3 | null => {
  const n = Math.hypot(v[0], v[1], v[2])
  return n > 1e-9 ? [v[0] / n, v[1] / n, v[2] / n] : null
}
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const angle = (a: V3, b: V3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * DEG
export const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
export const quant = (xs: number[], p: number) => {
  const s = xs.filter(fin).sort((a, b) => a - b)
  if (!s.length) return NaN
  const i = (s.length - 1) * p
  const lo = Math.floor(i)
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo)
}
export const med = (xs: number[]) => quant(xs, 0.5)
export const f1 = (x: number | null | undefined, d = 1) => (fin(x) ? x.toFixed(d) : '—')
export const pc = (a: number, b: number) => (b > 0 ? `${a}/${b}` : '—')
// AUC：xs（崩れ）が ys（ほか）より大きい割合。0.5 は分からない、1 は完全に分かれる
export const auc = (xs: number[], ys: number[]) => {
  const a = xs.filter(fin)
  const b = ys.filter(fin)
  if (!a.length || !b.length) return NaN
  let w = 0
  for (const x of a) for (const y of b) w += x > y ? 1 : x === y ? 0.5 : 0
  return w / (a.length * b.length)
}

// 値のある最初と最後の時刻（場所ごとの値は時刻順）
export const spanOf = (nodes: Record<string, { tt: number }[]>): [number, number] => {
  const xs = Object.values(nodes).filter((x) => x.length)
  return [Math.min(...xs.map((x) => x[0].tt)), Math.max(...xs.map((x) => x[x.length - 1].tt))]
}

export const readLog = (file: string) => (JSON.parse(readFileSync(join(DIR, file), 'utf8')) as { log: RunLog; session?: unknown }).log

// ---- 記録を読む ----

// /lab/ の答えつきの記録（src/modes/phone/drill.ts）の key も入れる：頭の並びの猫背2種類（目線は前 hunchEyes・頭も落とす hunchDown）、
// 走ったまま戻す back（Mac の gap と同じ扱い）。腰の並びの腰落ち3段は sit とみる
export const KIND: Record<string, Kind> = {
  normal1: 'normal', normal2: 'normal', gap: 'gap', hunch: 'hunch', head: 'head', open: 'open', sit: 'sit', bouncy: 'bouncy', over: 'over', lean: 'lean', down: 'down',
  hunchEyes: 'hunch', hunchDown: 'hunch', back: 'gap', sitlight: 'sit', sitmid: 'sit', sitdeep: 'sit',
}

export type NodeD = { place: string; name: string; samples: { tt: number; a: V3; g: V3 }[] }
export const nodesOf = (s: SensorLog): NodeD[] => decodeNodes(s, decodeBlock)
export const hzOf = (s: SensorLog, i: number) => 100 / (s.strides?.[i] ?? s.stride ?? 2)

// センサーの値を、場所ごとに（swap：付け違えを直す。[記録の枠, 本当の場所] の組）
export function nodeMap(s: SensorLog, swap: Record<string, string> = {}) {
  const nodes: Run['nodes'] = {}
  const dup: Run['dup'] = {}
  nodesOf(s).forEach((n, i) => {
    if (!n.name || !n.samples.length) return
    const place = swap[n.place] ?? n.place
    nodes[place] = n.samples.map((x) => ({ tt: x.tt, a: x.a, g: x.g }))
    dup[place] = Math.max(1, Math.round(hzOf(s, i) / 25) === 1 ? 4 : 1)
  })
  return { nodes, dup }
}

// Mac の区間の指示（drill-….json）を、その記録の時計に直す。時計のずれは、ジャンプがはっきりしていれば npm run merge と同じ決まりで直す
export function drillSections(drillFile: string, log: RunLog, nodes: Run['nodes'], end: number, notes: string[], offMs?: number): { sections: Section[]; offMs: number } {
  const d = JSON.parse(readFileSync(join(DIR, drillFile), 'utf8')) as { jumpAt: number | null; sections: { key: string; name: string; announceAt: number; start: number | null; end: number | null }[] }
  const epoch = (t: number) => log.clock!.epochMs + t * 1000 - log.clock!.perfMs
  let off = offMs
  if (off === undefined) {
    const pick = ['胸', '頭', '左足首', '右足首'].map((p) => nodes[p]).find((x) => x?.length)
    const jump = pick && d.jumpAt !== null ? findAccJump(pick.map((s) => ({ T: epoch(s.tt), a: s.a })), d.jumpAt) : null
    const o = clockOffset(jump, d.jumpAt, undefined) as { off: number; how: string; lag: number | null }
    off = o.off
    notes.push(`時計：${o.how === 'jump' ? `ジャンプにそろえた（動いた時刻 −「はい」 ${f1(o.lag, 2)}秒 → ずれ ${f1(off / 1000, 2)}秒）` : `端末の時計のまま（ジャンプ ${jump ? `目立ち ${f1(jump.strength)}` : 'なし'}）`}`)
  } else notes.push(off === 0 ? '時計：端末の時計のまま（この記録にはジャンプが入っていない）' : `時計：同じ晩の前の記録のずれ ${f1(off / 1000, 2)}秒 を使った（この区間の記録にはジャンプがない）`)
  const fromMac = (T: number) => (T + off! - log.clock!.epochMs + log.clock!.perfMs) / 1000
  const sections: Section[] = []
  for (const s of d.sections) {
    if (s.start === null) continue
    const kind = KIND[s.key] ?? 'other'
    const e = s.end !== null ? fromMac(s.end) : end
    sections.push({ kind, name: s.name, announce: fromMac(s.announceAt), start: fromMac(s.start), end: Math.min(e, end) })
  }
  return { sections: sections.filter((s) => s.start < end - 1), offMs: off }
}

// /lab/ の腰のスマホの記録の区間の印（protocol:<key>:start / end。drill.ts）から区間を作る。Mac の drill の記録の代わり。
// 腰のスマホの記録とセンサーの記録は同じ時計（clock が同じ）なので、時刻はそのままセンサーの記録の秒として使える（2026-11-09 の記録で clock と t がそろうことを確かめた）。
// センサーの記録にも同じ印が写っている（2026-12-07 から）が、言葉は腰のスマホの記録にしかないので、腰のスマホの記録の events を渡す
// （センサーの記録を渡すと、announce は始まりと同じになる）。
// announce：名前とやり方を言い始めた時刻（始まりの 25〜1秒前の言葉のうち、いちばん早いもの。なければ始まり）、start：合図（「はい、どうぞ」）。
// 準備・ジャンプ・立つ（jump1・still）と自由走（free）は other。終わりの印がない区間は end まで
export function markSections(events: [number, string][], end: number): Section[] {
  const open = new Map<string, number>()
  const out: Section[] = []
  const said = events.filter(([, x]) => !/^[a-z]+:/.test(x)).map(([t]) => t)
  for (const [t, x] of events) {
    const m = /^protocol:(.+):(start|end)$/.exec(x)
    if (!m) continue
    if (m[2] === 'start') open.set(m[1], t)
    else if (open.has(m[1])) {
      out.push(sec(m[1], open.get(m[1])!, t))
      open.delete(m[1])
    }
  }
  for (const [k, a] of open) out.push(sec(k, a, end))
  return out.sort((a, b) => a.start - b.start).filter((s) => s.start < end - 1)
  function sec(key: string, a: number, b: number): Section {
    const kind = KIND[key] ?? 'other'
    // 崩しの名前とやり方は始まりの十数秒前（drill.ts の lead）
    const before = kind === 'normal' || kind === 'gap' || kind === 'other' ? [] : said.filter((u) => u >= a - 25 && u < a - 1)
    return { kind, key, name: key, announce: before.length ? Math.min(...before) : a, start: a, end: Math.min(b, end) }
  }
}

export const intervalsRunning = (events: [number, string][], end: number) => {
  const iv: [number, number][] = []
  let on: number | null = null
  for (const [t, x] of events) {
    if (/^sensor:run on/.test(x)) on ??= t
    else if (/^sensor:run off/.test(x) && on !== null) {
      iv.push([on, t])
      on = null
    }
  }
  if (on !== null) iv.push([on, end])
  return (t: number) => iv.some(([a, b]) => t >= a && t < b)
}

export const eventTimes = (events: [number, string][], re: RegExp) => events.filter((e) => re.test(e[1])).map((e) => e[0])
export const HUNCH_VOICE = /^背中が丸まっています/

export function poseCalls(log: RunLog): Call[] {
  const calls: Call[] = []
  const cam = log.sensors?.pose?.cam
  for (const [t, x] of log.events) {
    const m = /^sensor:pose (a|b) /.exec(x)
    if (m) calls.push({ t, do: m[1] as 'a' | 'b', cam: cam?.[m[1] as 'a' | 'b'] ?? null })
    else if (/^sensor:poseDiff /.test(x)) calls.push({ t, do: 'cal' })
  }
  if (!calls.length) {
    const t = log.sensors?.stand?.t ?? log.sensors?.head?.stand?.t ?? eventTimes(log.events, /^sensor:(stand|headStand)$/)[0]
    if (t !== undefined) calls.push({ t, do: 'stand' })
  }
  return calls
}

export const secRows = (s: SensorLog | undefined, names: string[]) => {
  const cols = s?.secCols ?? []
  const ix = names.map((n) => cols.indexOf(n))
  return (s?.sec ?? []).map((r) => ix.map((i) => (i < 0 ? null : (r[i] ?? null))))
}

// センサーラン（rfc-sensor-….json）
export function loadSensorRun(id: string, label: string, file: string, drill: string | null, o: { offMs?: number; swap?: Record<string, string>; phone?: string } = {}): Run & { offMs: number } {
  const log = readLog(file)
  // 腰のスマホの値（waistRaw・sec の wgx〜wgz）は、いまの決まり（src/modes/phone/axes.ts：端末の x・y・z 軸、加速度は W3C の向き）にそろえて読む。
  // 印のない前の記録（2026-12-07 より前）は、角速度の並びと iOS のウェブの加速度の符号を直す
  const s = currentSensorWaist(log.sensors!, log.events).sensors
  const notes: string[] = []
  const { nodes, dup } = nodeMap(s, o.swap)
  const [t0, t1] = spanOf(nodes)
  // 区間：Mac の drill の記録があればそれ。なければ、いっしょに記録した腰のスマホの記録（/lab/）の区間の印（同じ時計。ずれ 0）
  // 腰スマホの記録も、いまの決まりにそろえて読む（axes.ts の currentPhoneLog）
  const phoneLog = o.phone ? currentPhoneLog((JSON.parse(readFileSync(join(DIR, o.phone), 'utf8')) as { log: RunLog & { columns: string[]; rows: number[][]; device?: { userAgent?: string } } }).log) : null
  const ds = drill
    ? drillSections(drill, log, nodes, t1, notes, o.offMs)
    : phoneLog?.events.some(([, x]) => x.startsWith('protocol:'))
      ? (notes.push('区間：腰のスマホの記録の区間の印（protocol:…）から。同じスマホの同じ時計なので、ずれ 0'), { sections: markSections(phoneLog.events, t1), offMs: 0 })
      : { sections: [], offMs: 0 }
  const waistDir = secRows(s, ['t', 'wgx', 'wgy', 'wgz']).filter((r) => r.every(fin)).map((r) => ({ t: r[0] as number, g: [r[1], r[2], r[3]] as V3 }))
  const waistRaw: Run['waistRaw'] = []
  if (o.phone) {
    // 腰スマホの記録の生の値（同じスマホ・同じ時計）
    const ph = phoneLog!
    const c = (n: string) => ph.columns.indexOf(n)
    const [it, ix, iy, iz, gx, gy, gz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map(c)
    // 重力の向きは、1秒ごとに加速度をそのまま足してから長さ1にする（センサーランの腰の値＝ならした加速度の向き、と同じ見方）。
    // 1件ずつ長さ1にしてから平均すると、空中（加速度がほぼ 0）の件の向きが同じ重さで入り、走り方（弾み方）が変わるだけで向きが動いて見える。
    // 2026-12-03 の1回目の結果は、そのやり方で 11-09 の腰の値を出していた（猫背で 8.3°・4.8° と出たが、足してから出すと 0.7°・1.1°）
    const acc = new Map<number, { s: V3; n: number }>()
    for (const r of ph.rows) {
      if (![r[it], r[ix], r[iy], r[iz]].every(fin)) continue
      waistRaw.push({ t: r[it], a: [r[ix], r[iy], r[iz]], w: [r[gx] ?? 0, r[gy] ?? 0, r[gz] ?? 0] })
      const k = Math.floor(r[it])
      const e = acc.get(k) ?? { s: [0, 0, 0] as V3, n: 0 }
      e.s[0] += r[ix]
      e.s[1] += r[iy]
      e.s[2] += r[iz]
      e.n++
      acc.set(k, e)
    }
    for (const [k, e] of [...acc].sort((a, b) => a[0] - b[0])) {
      const u = e.n >= 20 ? norm(e.s) : null
      if (u) waistDir.push({ t: k + 0.5, g: u })
    }
  } else {
    // センサーランの記録に残した腰の生の値（sensors.waistRaw。2026-11-14 の記録から。1秒ごとの向きは、記録の wgx〜 をそのまま使う）
    const w = s as SensorLog & { waistRawCols?: string[]; waistRaw?: (number | null)[][] }
    const c = (n: string) => (w.waistRawCols ?? []).indexOf(n)
    const [it, ix, iy, iz, gx, gy, gz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map(c)
    for (const r of w.waistRaw ?? []) {
      const v = [r[it], r[ix], r[iy], r[iz]]
      if (!v.every((x) => x !== null && fin(x))) continue
      waistRaw.push({ t: r[it]!, a: [r[ix]!, r[iy]!, r[iz]!], w: [r[gx] ?? 0, r[gy] ?? 0, r[gz] ?? 0] })
    }
  }
  return {
    id, label, nodes, dup, sections: ds.sections, offMs: ds.offMs,
    running: intervalsRunning(log.events, t1),
    calls: poseCalls(log),
    cam: null,
    belt: (() => {
      const e = log.events.find((x) => /^belt:kmh /.test(x[1]))
      return e ? Number(e[1].split(' ')[1]) : undefined
    })(),
    waistDir, waistRaw,
    camHunch: [],
    recRun: secRows(s, ['t', 'run']).filter((r) => fin(r[0])).map((r) => ({ t: r[0] as number, run: r[1] === 1 })),
    recorded: { chest: eventTimes(log.events, /^sensor:hunch /), head: eventTimes(log.events, /^sensor:head /) },
    poseDegs: { chest: s.pose?.degs ?? [], head: s.head?.pose?.degs ?? [], waist: s.waist?.deg ?? null },
    t0, t1, notes,
  }
}

// カメラ版の記録（センサーの値が中に入っている。同じスマホ・同じ時計）
// stopGate：最後に歩数で走っていた行から 8秒までは、立ち止まっても走っているとみる（走ったときのアプリに近い。scripts/replay-sensor.mjs の --gate stop。物を拾った数秒を流すため）
export function loadCameraRun(id: string, label: string, file: string, sectionsOf: (log: RunLog, nodes: Run['nodes'], end: number, notes: string[]) => Section[], level: Level, stopGate = false): Run {
  const log = readLog(file)
  const s = log.sensors!
  const notes: string[] = []
  const { nodes, dup } = nodeMap(s)
  const [t0, t1] = spanOf(nodes)
  const rows = cameraRows(log) as { t: number; phase: string; moving: boolean; trunk: number; headLean: number }[]
  const rt = rows.map((r) => r.t)
  const at = (t: number) => {
    let lo = 0
    let hi = rt.length - 1
    if (hi < 0 || t < rt[0]) return null
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (rt[m] <= t) lo = m
      else hi = m - 1
    }
    return rows[lo]
  }
  // 走っているか：いちばん近い前のカメラの行（段階が run で、歩数で走っていた）。間引いて撮った間（20秒まで）は前の行のまま（scripts/replay-sensor.mjs と同じ）
  const lastMoving: number[] = []
  rows.forEach((r, i) => (lastMoving[i] = r.moving ? r.t : (lastMoving[i - 1] ?? -Infinity)))
  const idx = (t: number) => {
    let lo = 0
    let hi = rt.length - 1
    if (hi < 0 || t < rt[0]) return -1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (rt[m] <= t) lo = m
      else hi = m - 1
    }
    return lo
  }
  const running = (t: number) => {
    const i = idx(t)
    if (i < 0) return false
    const r = rows[i]
    return r.phase === 'run' && (stopGate ? t - lastMoving[i] < 8 : r.moving) && t - r.t < 20
  }
  const cam = (t: number): Cam | null => {
    const r = at(t)
    return r && r.phase === 'run' && t - r.t < 1 && fin(r.trunk) && fin(r.headLean) ? { trunk: r.trunk, head: r.headLean } : null
  }
  return {
    id, label, nodes, dup, sections: sectionsOf(log, nodes, t1, notes),
    running, calls: poseCalls(log), cam, level,
    belt: undefined,
    waistDir: [], waistRaw: [],
    camHunch: eventTimes(log.events, HUNCH_VOICE),
    recRun: [],
    recorded: { chest: eventTimes(log.events, /^sensor:hunch /), head: eventTimes(log.events, /^sensor:head /) },
    poseDegs: { chest: s.pose?.degs ?? [], head: s.head?.pose?.degs ?? [], waist: null },
    t0, t1, notes,
  }
}

// 11-03 の台本（drill-20261103-150914.csv：言い始めの時刻・長さ・言葉）。言い終えるまで約5秒とみる
export function csvSections(log: RunLog, end: number): Section[] {
  const path = join(MAC_DIR, 'drill-20261103-150914.csv')
  if (!existsSync(path)) return []
  const kindOf = (text: string): Kind => (/猫背で走/.test(text) ? 'hunch' : /胸を張ってください/.test(text) ? 'open' : /頭だけ前/.test(text) ? 'head' : /足を前に出して/.test(text) ? 'over' : /走り出して/.test(text) ? 'other' : 'normal')
  return readFileSync(path, 'utf8').trim().split('\n').slice(1).map((l) => {
    const [ms, sec, ...rest] = l.split(',')
    const text = rest.join(',')
    const a = (Number(ms) - log.clock!.epochMs + log.clock!.perfMs) / 1000
    const kind = kindOf(text)
    // ふつうに戻す区間は、戻しと同じ扱い（始めの15秒は数えない）
    return { kind: kind === 'normal' && /戻して/.test(text) ? 'gap' : kind, name: text.slice(0, 14), announce: a, start: a + 5, end: Math.min(a + Number(sec), end) } as Section
  }).filter((s) => s.start < end)
}

// Mac のテスト（hardware/sensor/tools/coach.py の記録。imu.csv は 100Hz、phases.csv は区切りの始まり）
export function loadMacRecord(id: string, label: string, dir: string): Run {
  const places: Record<string, string> = { 'RFC-IMU-1': '頭', 'RFC-IMU-2': '胸', 'RFC-IMU-4': '右手首', 'RFC-IMU-3': '左足首', 'RFC-IMU-6': '右足首' }
  const ph = readFileSync(join(MAC_DIR, dir, 'phases.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(','))
  const base = Number(ph[0][1]) / 1000
  const phases = ph.map(([name, ms]) => ({ name, t: Number(ms) / 1000 - base }))
  const lines = readFileSync(join(MAC_DIR, dir, 'imu.csv'), 'utf8').trim().split('\n')
  const col = Object.fromEntries(lines[0].split(',').map((c, i) => [c, i]))
  const per = new Map<string, { ms: number; pc: number; a: V3; g: V3 }[]>()
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',')
    const e = per.get(c[col.node]) ?? []
    e.push({ ms: Number(c[col.time_ms]), pc: Number(c[col.pc_ms]), a: [Number(c[col.ax_g]), Number(c[col.ay_g]), Number(c[col.az_g])], g: [Number(c[col.gx_dps]), Number(c[col.gy_dps]), Number(c[col.gz_dps])] })
    per.set(c[col.node], e)
  }
  const nodes: Run['nodes'] = {}
  const dup: Run['dup'] = {}
  for (const [name, xs] of per) {
    const place = places[name]
    if (!place) continue
    // センサーの時刻に、届いた時刻との差のいちばん小さい値（いちばん遅れの少なかった件）を足す（scripts/replay-sensor.mjs の macRecord と同じ）
    let off = Infinity
    for (const x of xs) off = Math.min(off, x.pc - x.ms)
    nodes[place] = xs.map((x) => ({ tt: (x.ms + off) / 1000 - base, a: x.a, g: x.g })).sort((a, b) => a.tt - b.tt)
    dup[place] = 1
  }
  const RUN = new Set(['走り出す', 'ふつうに走る', '猫背で走る', '胸を張って走る', '振動に気づくか'])
  const phaseAt = (t: number) => {
    let p: string | null = null
    for (const x of phases) if (x.t <= t) p = x.name
    return p
  }
  const sections: Section[] = []
  phases.slice(0, -1).forEach((p, i) => {
    const kind: Kind = p.name === '猫背で走る' ? 'hunch' : p.name === '胸を張って走る' ? 'open' : p.name === 'ふつうに走る' ? (i > 2 ? 'gap' : 'normal') : 'other'
    sections.push({ kind, name: p.name, announce: p.t, start: p.t + 3, end: phases[i + 1].t })
  })
  const [t0, t1] = spanOf(nodes)
  return {
    id, label, nodes, dup, sections,
    running: (t) => RUN.has(phaseAt(t) ?? ''),
    calls: [{ t: phases.find((x) => x.name === '走り出す')!.t, do: 'stand' }],
    cam: null,
    waistDir: [], waistRaw: [], camHunch: [], recRun: [],
    recorded: { chest: [], head: [] },
    poseDegs: { chest: [], head: [], waist: null },
    t0, t1,
    notes: ['区切りの始まりから3秒は、姿勢を作る間として除いた'],
  }
}

// ---- 流し直し（アプリの道そのまま）----

export type Hub = { nodes: { name: string | null; status: string }[]; listeners: Set<(node: number, t: number, p: Packet) => void>; refresh: () => void }
export const hub = sensors as unknown as Hub
export const TICK = 0.1
export const RAW = new Uint8Array(12)

export interface Replayed {
  events: [number, string][]
  chest: number[] // 胸の知らせ（sensor:hunch）
  head: number[] // 頭の知らせ（sensor:head）
  yields: number[]
  bends: number[]
  shadows: number[] // 頭の b からの見張り（記録だけ）
  sits: number[] // 腰落ち（記録だけ。waist:sit）
  sec: Record<string, number | null>[]
  steps: number[] // 足首の1歩が決まった t
  log: SensorLog | undefined
  modes: string // 2つの立ち方の決まり方
  calAt: number | null // 2つの立ち方が決まった測り（run.calls の何番目の cal か）。立ち方が1つなら null
  learned: { chest: number | null; head: number | null } // 走る前傾を覚えた t
}

// calls：立った姿勢・2つの立ち方の測り（なければ記録のまま）
export async function replay(run: Run, withChest: boolean, calls: Call[] = run.calls): Promise<Replayed> {
  const places = Object.keys(run.nodes).filter((p) => (withChest || p !== '胸') && SLOTS.some((s) => s.place === p && s.name))
  hub.nodes.forEach((n) => (n.status = n.name ? 'idle' : 'none'))
  for (const p of places) hub.nodes[SLOTS.findIndex((s) => s.place === p)].status = 'connected'
  hub.refresh()
  const events: [number, string][] = []
  let now = run.t0
  const waist = run.waistRaw.length ? new WaistPhone((t, text) => events.push([t, text]), () => () => {}, () => now) : null
  const session = new SensorSession((t, text) => events.push([t, text]), run.level, { belt: () => run.belt, waist })
  session.voice = false
  const at = Object.fromEntries(places.map((p) => [p, 0]))
  let wi = 0
  let ci = 0
  let done = false // 立った姿勢が決まった（そのあとの測り直しの記録は使わない。アプリは決まったら測り直さない）
  const lastCal = calls.map((c) => c.do).lastIndexOf('cal')
  const modes: string[] = []
  let calAt: number | null = null
  let seq = 0
  for (let k = 0; ; k++) {
    const t = Math.round((run.t0 + k * TICK) * 1000) / 1000
    if (t > run.t1 + TICK) break
    now = t
    for (const p of places) {
      const xs = run.nodes[p]
      const samples: Packet['samples'] = []
      while (at[p] < xs.length && xs[at[p]].tt <= t) {
        const x = xs[at[p]++]
        for (let j = 0; j < run.dup[p]; j++) samples.push({ seq: seq++ & 0xffff, t: x.tt * 1000, g: x.g, a: x.a, raw: RAW })
      }
      if (samples.length) for (const fn of hub.listeners) fn(SLOTS.findIndex((s) => s.place === p), t, { seq: samples[0].seq, range: 16, n: samples.length, samples })
    }
    if (waist) while (wi < run.waistRaw.length && run.waistRaw[wi].t <= t) {
      const w = run.waistRaw[wi++]
      waist.sample(w.t, w.a, w.w)
    }
    while (ci < calls.length && calls[ci].t <= t) {
      const c = calls[ci]
      if (!done) {
        if (c.do === 'stand') done = session.stand(c.t, STILL.sec)
        else if (c.do === 'a' || c.do === 'b') session.pose(c.do, c.t, STILL.sec, c.cam ?? null)
        else {
          // 測り直しの記録が尽きたら、もう測り直さない（final）として決めさせる
          const r = session.calibrate(c.t, ci === lastCal || session.poseTries >= POSE.retries)
          if (!r.retry) {
            done = true
            calAt = ci
            modes.push(...r.parts.filter((x) => x.mode !== 'none').map((x) => `${x.place} ${x.mode} ${f1(x.deg)}°（${session.poseTries}回目）`))
          }
        }
      }
      ci++
    }
    session.tick(t, run.running(t), run.cam?.(t) ?? null)
    // 手元にためたブロックは要らないので捨てる（記録の作り直しはしない）
    if (k % 600 === 0) {
      const cur = session.current()
      if (cur) cur.blocks.length = 0
    }
  }
  const steps = session.contactSteps.map((x) => x.t)
  const log = session.finish()
  // 知らせの events は、振動の結果を待ってから入る（session.ts の notify）
  await new Promise((r) => setTimeout(r, 0))
  events.sort((a, b) => a[0] - b[0])
  hub.nodes.forEach((n) => (n.status = n.name ? 'idle' : 'none'))
  hub.refresh()
  const cols = log?.secCols ?? SEC_COLS
  const sec = (log?.sec ?? []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? null])))
  return {
    events,
    chest: eventTimes(events, /^sensor:hunch /),
    head: eventTimes(events, /^sensor:head /),
    yields: eventTimes(events, /^sensor:yield /),
    bends: eventTimes(events, /^sensor:bend /),
    shadows: eventTimes(events, /^sensor:shadow /),
    sits: eventTimes(events, /^waist:sit /),
    sec, steps, log, modes: modes.join('、') || (calls.some((c) => c.do === 'stand') ? '立ち方は1つ' : '—'),
    calAt,
    learned: { chest: eventTimes(events, /^sensor:runLean /)[0] ?? null, head: eventTimes(events, /^sensor:headLean /)[0] ?? null },
  }
}

// ---- 区間の値 ----

export const meanDir = (xs: { tt: number; a: V3 }[], a: number, b: number): V3 | null => {
  // 二分探索で窓の頭を探す
  let lo = 0
  let hi = xs.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (xs[m].tt < a) lo = m + 1
    else hi = m
  }
  const s: V3 = [0, 0, 0]
  let n = 0
  for (let i = lo; i < xs.length && xs[i].tt < b; i++) {
    for (let j = 0; j < 3; j++) s[j] += xs[i].a[j]
    n++
  }
  return n >= 20 ? norm(s) : null
}
// ジャイロの大きさの平均（振れ幅の見当。手首）
export const meanGyro = (xs: Smp[], a: number, b: number) => {
  let s = 0
  let n = 0
  for (const x of xs) if (x.tt >= a && x.tt < b) {
    s += Math.hypot(x.g[0], x.g[1], x.g[2])
    n++
  }
  return n >= 20 ? s / n : NaN
}

// 加速度の大きさのばらつき（標準偏差。揺れの強さ）
export const accStd = (xs: Smp[] | undefined, a: number, b: number) => {
  if (!xs) return NaN
  const v: number[] = []
  for (const x of xs) if (x.tt >= a && x.tt < b) v.push(Math.hypot(x.a[0], x.a[1], x.a[2]))
  if (v.length < 20) return NaN
  const m = v.reduce((p, q) => p + q, 0) / v.length
  return Math.sqrt(v.reduce((p, q) => p + (q - m) ** 2, 0) / v.length)
}

// 切り方（sim/plan-no-chest.md の 3.3）：相手＝案内の 20秒前〜1秒前、区間＝始まり +3秒〜+15秒
export const REF: [number, number] = [-20, -1]
export const SEG: [number, number] = [3, 15]
export const LEAD = 4 // 作りものの区間：案内から始まりまで（Mac の区間の指示では 3.5〜4.7秒）
export type Win = { ref: [number, number]; seg: [number, number] }
export const winOf = (s: Section): Win => ({ ref: [s.announce + REF[0], s.announce + REF[1]], seg: [s.start + SEG[0], Math.min(s.start + SEG[1], s.end)] })

// 走っていた間（0.5秒ごとに見る。5秒より短い途切れはつなぐ：カメラ版の「走っている」は1コマごとで、ときどき1コマだけ途切れる）
export function runSpans(run: Run): [number, number][] {
  const out: [number, number][] = []
  let a: number | null = null
  let last = -Infinity
  for (let t = run.t0; t <= run.t1 + 0.5; t += 0.5) {
    const r = t <= run.t1 && run.running(t)
    if (r) {
      a ??= t
      last = t
    } else if (a !== null && t - last > 5) {
      out.push([a, last])
      a = null
    }
  }
  if (a !== null) out.push([a, last])
  return out
}

// ふつうに走っていた間（作りものの区間を置く・知らせを10分あたりで数える）
export function normalSpans(run: Run): [number, number][] {
  const lim = run.validUntil ?? Infinity
  return normalSpansAll(run).map(([a, b]) => [a, Math.min(b, lim)] as [number, number]).filter(([a, b]) => b - a > 1)
}
export function normalSpansAll(run: Run): [number, number][] {
  const spans = runSpans(run)
  const runStart = spans.find(([a, b]) => b - a > 10)?.[0] ?? run.t1
  // 区間のない記録：走っていた間（45秒より長い続き）。走り出して60秒より後
  if (!run.sections.length) return spans.map(([a, b]) => [Math.max(a, runStart + 60), b] as [number, number]).filter(([a, b]) => b - a > 45)
  const out: [number, number][] = []
  for (const s of run.sections) {
    if (s.kind === 'normal') out.push([Math.max(s.start, runStart + 60), s.end])
    else if (s.kind === 'gap') out.push([s.start + 15, s.end])
  }
  return out.filter(([a, b]) => b - a > 1)
}

export const nullWins = (run: Run): Win[] => {
  const out: Win[] = []
  for (const [a, b] of normalSpans(run)) for (let tau = a - REF[0]; tau + LEAD + SEG[1] <= b; tau += 5) out.push({ ref: [tau + REF[0], tau + REF[1]], seg: [tau + LEAD + SEG[0], tau + LEAD + SEG[1]] })
  return out
}

export interface Vals {
  head: number // 頭：向きの変わり（度。向きによらない）
  headF: number // 頭：b → a の向きに沿った増え（2つの立ち方がある記録だけ）
  chest: number // 胸（比べる相手）
  waist: number // 腰のスマホ：向きの変わり
  waistZ: number // 腰のスマホ：画面に直角な成分の変わり（符号は 立つ → 走り出し を正に）
  headWaist: number // 頭 − 腰（符号つきどうし）
  wrist: number // 手首：向きの変わり（試し）
  wristGyro: number // 手首：角速度の大きさの比（試し）
  headShake: number // 頭：加速度の大きさのばらつき（揺れの強さ）の比（試し）
}

export function valsOf(run: Run, w: Win, ctx: { headFwd: { b: V3; f: V3 } | null; waistSign: number | null }): Vals {
  const two = (xs: { tt: number; a: V3 }[] | undefined) => {
    if (!xs) return null
    const r = meanDir(xs, w.ref[0], w.ref[1])
    const s = meanDir(xs, w.seg[0], w.seg[1])
    return r && s ? { r, s } : null
  }
  const along = (u: V3, b: V3, f: V3) => {
    const c = Math.max(-1, Math.min(1, dot(u, b)))
    const d: V3 = [u[0] - c * b[0], u[1] - c * b[1], u[2] - c * b[2]]
    return Math.atan2(dot(d, f), c) * DEG
  }
  const h = two(run.nodes['頭'])
  const c = two(run.nodes['胸'])
  const wr = two(run.nodes['左手首'] ?? run.nodes['右手首'])
  const wxs = run.waistDir.map((x) => ({ tt: x.t, a: x.g }))
  const wa = wxs.length ? (() => {
    const r = meanDirN(wxs, w.ref[0], w.ref[1])
    const s = meanDirN(wxs, w.seg[0], w.seg[1])
    return r && s ? { r, s } : null
  })() : null
  const headF = h && ctx.headFwd ? along(h.s, ctx.headFwd.b, ctx.headFwd.f) - along(h.r, ctx.headFwd.b, ctx.headFwd.f) : NaN
  const waistZ = wa && ctx.waistSign ? ctx.waistSign * (Math.asin(wa.s[2]) - Math.asin(wa.r[2])) * DEG : NaN
  const wrx = run.nodes['左手首'] ?? run.nodes['右手首']
  return {
    head: h ? angle(h.r, h.s) : NaN,
    headF,
    chest: c ? angle(c.r, c.s) : NaN,
    waist: wa ? angle(wa.r, wa.s) : NaN,
    waistZ,
    headWaist: fin(headF) && fin(waistZ) ? headF - waistZ : NaN,
    wrist: wr ? angle(wr.r, wr.s) : NaN,
    wristGyro: wrx ? meanGyro(wrx, w.seg[0], w.seg[1]) / meanGyro(wrx, w.ref[0], w.ref[1]) : NaN,
    headShake: accStd(run.nodes['頭'], w.seg[0], w.seg[1]) / accStd(run.nodes['頭'], w.ref[0], w.ref[1]),
  }
}
// 腰のスマホは1秒ごとの値のこともあるので、窓に 6件あればよい
export const meanDirN = (xs: { tt: number; a: V3 }[], a: number, b: number): V3 | null => {
  const s: V3 = [0, 0, 0]
  let n = 0
  for (const x of xs) if (x.tt >= a && x.tt < b) {
    const u = norm(x.a)
    if (!u) continue
    for (let j = 0; j < 3; j++) s[j] += u[j]
    n++
  }
  return n >= 6 ? norm(s) : null
}

// 頭の前の向き（b → a）と、腰のスマホの符号（立つ → 走り出し を正に）
export function ctxOf(run: Run, log: SensorLog | undefined) {
  const p = log?.head?.pose
  let headFwd: { b: V3; f: V3 } | null = null
  if (p?.a && p.b && (p.deg ?? 0) >= 3) {
    const a = p.a as V3
    const b = p.b as V3
    const c = dot(a, b)
    const f = norm([a[0] - c * b[0], a[1] - c * b[1], a[2] - c * b[2]])
    if (f) headFwd = { b, f }
  }
  let waistSign: number | null = null
  const standT = run.calls.length ? run.calls[run.calls.length - 1].t : null
  const wxs = run.waistDir.map((x) => ({ tt: x.t, a: x.g }))
  let runStart: number | null = null
  for (let t = run.t0; t < run.t1; t += 0.5) if (run.running(t)) {
    runStart = t
    break
  }
  if (standT !== null && runStart !== null && wxs.length) {
    const st = meanDirN(wxs, standT - 3, standT + 0.01)
    const rn = meanDirN(wxs, runStart + 10, runStart + 60)
    if (st && rn) {
      const d = (Math.asin(rn[2]) - Math.asin(st[2])) * DEG
      if (Math.abs(d) >= 2) waistSign = Math.sign(d)
    }
  }
  return { headFwd, waistSign }
}

// ---- 走っているかの見分け（頭だけ・胸も）を、記録の「走っている」と比べる ----
export function gateCheck(run: Run, withChest: boolean) {
  const g = new MotionGate()
  const places = ['胸', '頭', '左足首', '右足首'].filter((p) => run.nodes[p] && (withChest || p !== '胸'))
  const at = Object.fromEntries(places.map((p) => [p, 0]))
  const out: { t: number; run: boolean; place: string | null }[] = []
  for (let t = run.t0; t <= run.t1; t += TICK) {
    for (const p of places) {
      const xs = run.nodes[p]
      while (at[p] < xs.length && xs[at[p]].tt <= t) {
        const x = xs[at[p]++]
        g.sample(p, x.tt, x.a, x.g)
      }
    }
    const r = g.update(t)
    out.push({ t, run: r, place: g.last.place })
  }
  return out
}
