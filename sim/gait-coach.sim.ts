// 仮想実験（カメラ版のピッチ・上下動の声）：今日の基準からのピッチの下がり・上下動の増え（src/modes/camera/gaitDrift.ts、数字は params.ts の GAIT_DRIFT・LIMITS）を
//   声にしたとして、アプリのコーチ（coach.ts、アプリと同じ間引き）に通し、
//   ① ふつうの走りの外れた声（10分あたり）、② 同じ速さでピッチを下げた走り（Van Hooren の lowfreq）に声が出る割合と秒（ピッチを上げた走り highfreq も）、
//   ③ 上下動を増やした走りに声が出る割合、④ ベルトの速さを変えただけで出る声、⑤ 自分の記録に通し直した声 を数える。
//   走り：研究データ（RBDS 秒速2.5・3.5・4.5m、Riglet 楽・速い、Van Hooren 秒速2.78・3.0・3.33・4.0・5.0m と lowfreq・highfreq）の、
//     ベルトの速さが一定のところだけを切り出し（下の steady）、LongRun（sim/longrun.ts）で10分にのばして、実機の記録のコマの間隔で仮想のスマホ（真横）に映す。
//     速さを変える走りは、同じ人の2つの速さを LongRun でつなぐ（ベルトは一瞬で変わる。実際のベルトは数秒かけて変わる）。
//     ピッチを下げる・上げる走りは、同じ人の、ベルトの速さが ±4% で合うふつうの走りの間に入れる（sim/phone-change.sim.ts と同じ選び方）。
//     上下動を増やす走りは、データにないので、1歩ずつの上下動（gait.ts の GaitStep.vo）を何倍かにして作る（ピッチ・着地はそのまま。測り方のぶれは残る）
//   仮想のランナーは声を聞いても直さない。研究データの走りは1〜4分なので、何分もかけてのずれ（疲れ）は入らない
//   ⑤ 自分の記録（RFC_RUNS_DIR、既定 ~/Developer/research-data/runs/ の rfc-*.json のカメラ版）は、声にしたとして、すべての項目を見るとして
//     アプリのコードに通し直す（scripts/treadmill/replay.ts の replayCamera。全コマ記録はアプリと同じ間引きに通し直す）。
//     Mac の区間の記録（drill-*.json）があれば、ジャンプで時計を合わせて、声の出た区間を出す
// 動かし方：RBDS_DIR=… RIGLET_DIR=… VH_DIR=… VH_CAD_DIR=… npx vitest run --config sim/vitest.config.ts sim/gait-coach.sim.ts（結果は sim/result-gait-coach.md）
//   重い（1本 約10秒 × 約700本）。GAIT_COACH_CACHE=<フォルダ> を付けると1本ずつの結果をためて、2回目からはためた分を読む。
//   GAIT_COACH_SHARD=i/n（0 ≦ i < n）を付けると、その分の走りだけ通してためる（いくつか同時に動かすとき。最後に SHARD なしで動かすと、結果を書く）
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { loadRbdsLanding, loadRigletLanding, loadVhLanding, type LandingTrial } from './landing-data'
import { filmFrames } from './landing-film'
import { LongRun, type Source } from './longrun'
import { median } from '../src/modes/camera/landing'
import { Coach } from '../src/modes/camera/coach'
import { GaitWatch } from '../src/modes/camera/gait'
import { MotionDetector } from '../src/modes/camera/motion'
import { measure } from '../src/modes/camera/geometry'
import { applyStrictness, GAIT_DRIFT, LIMITS } from '../src/modes/camera/params'
import { CUE } from '../src/core/phrases'
import { RUNNING } from '../src/core/params'
import type { Frame, Session } from '../src/core/types'
import { findJump, replayCamera } from '../scripts/treadmill/replay'

const RBDS = process.env.RBDS_DIR
const RIGLET = process.env.RIGLET_DIR
const VH = process.env.VH_DIR
const VH_CAD = process.env.VH_CAD_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-gait-coach.md'
const ANY = !!(RBDS || RIGLET || VH || VH_CAD)
const CACHE = process.env.GAIT_COACH_CACHE
const SHARD = process.env.GAIT_COACH_SHARD?.split('/').map(Number)
const RUNS_DIR = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const LONG = 600

// 印が欠けて使えない Van Hooren のファイル（README.txt。sim/phone-change.sim.ts と同じ）
const SKIP = new Set(['Sub_06_278ms', 'Sub_12_4ms', 'Sub_18_5ms'])
// ベルトの速さが一定とみる幅（1歩ずつのベルトの速さの、5歩の中央値が、走りの中央値からこの割合の中）。両端は EDGE 秒落とす
const BAND = 0.04
const EDGE = 2
// ピッチを下げる・上げる走りと同じ速さとみる幅（sim/phone-change.sim.ts の MATCH）
const MATCH = 0.04

// ---- 研究データの走り ----
interface Spec {
  key: string // dataset:subject:cond
  dataset: LandingTrial['dataset']
  subject: string
  cond: string
  load: () => LandingTrial
}
interface Trial {
  src: Source
  key: string
  belt: number // ベルトの速さ（m/s）
  sec: number // 切り出した長さ（秒）
}

function specs(): Spec[] {
  const out: Spec[] = []
  if (RBDS) {
    const ids = [...new Set(readdirSync(RBDS).filter((f) => /^RBDS\d+static\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
    for (const id of ids) for (const sp of ['25', '35', '45']) if (existsSync(join(RBDS, `${id}runT${sp}forces.txt`))) out.push({ key: `rbds:${id}:${sp}`, dataset: 'rbds', subject: id, cond: sp, load: () => loadRbdsLanding(RBDS, id, sp) })
  }
  if (RIGLET) {
    for (const id of readdirSync(RIGLET).sort()) {
      for (const [pace, cond] of [['Comfortable', '楽'], ['Fast', '速い']]) {
        const p = join(RIGLET, id, `Session1/Treadmill_Run/Treadmill_Run_${pace}/Post_Process/Treadmill_Run_${pace}.c3d`)
        if (existsSync(p)) out.push({ key: `riglet:${id}:${cond}`, dataset: 'riglet', subject: id, cond, load: () => loadRigletLanding(p, id, cond) })
      }
    }
  }
  const vh = (dir: string | undefined, re: RegExp, cond: string) => {
    if (!dir) return
    for (const f of readdirSync(dir).sort()) {
      if (!re.test(f) || SKIP.has(f.replace(/\.c3d$/i, ''))) continue
      const subj = f.slice(0, 6)
      out.push({ key: `vh:${subj}:${cond}`, dataset: 'vh', subject: subj, cond, load: () => loadVhLanding(join(dir, f), subj, cond) })
    }
  }
  vh(VH, /^Sub_\d+_278ms\.c3d$/i, '278')
  vh(VH, /^Sub_\d+_3ms\.c3d$/i, '3')
  vh(VH, /^Sub_\d+_333(ms)?\.c3d$/i, '333')
  vh(VH, /^Sub_\d+_4ms\.c3d$/i, '4')
  vh(VH, /^Sub_\d+_5ms\.c3d$/i, '5')
  vh(VH_CAD, /^Sub_\d+_lowfreq\.c3d$/i, 'lowfreq')
  vh(VH_CAD, /^Sub_\d+_highfreq\.c3d$/i, 'highfreq')
  return out
}

// 接地している足首が後ろへ動く速さ（接地の 30〜60% の間）から、1歩ずつのベルトの速さ
function beltSeries(tr: LandingTrial): { t: number; v: number }[] {
  const out: { t: number; v: number }[] = []
  for (const c of tr.contacts) {
    const ps = tr.joints[c.side === 'R' ? 'ankleR' : 'ankleL']!
    const a = Math.round((c.on + 0.3 * (c.off - c.on)) * tr.fps)
    const b = Math.round((c.on + 0.6 * (c.off - c.on)) * tr.fps)
    if (b > a && ps[a] && ps[b]) out.push({ t: c.on, v: (ps[a][0] - ps[b][0]) / 1000 / ((b - a) / tr.fps) })
  }
  return out
}

// ベルトの速さが一定のところ（いちばん長い続き）だけを切り出す。ベルトに乗る前・速さを上げ下げしている間を、走りに混ぜないため
function steady(tr: LandingTrial, key: string): Trial | null {
  const bs = beltSeries(tr).filter((x) => Number.isFinite(x.v) && x.v > 1)
  if (bs.length < 30) return null
  const rm = bs.map((_, i) => median(bs.slice(Math.max(0, i - 2), i + 3).map((x) => x.v)))
  const med = median(rm)
  let best: [number, number] = [0, -1]
  for (let i = 0, s = 0; i < rm.length; i++) {
    if (Math.abs(rm[i] / med - 1) > BAND) s = i + 1
    else if (i - s > best[1] - best[0]) best = [s, i]
  }
  if (best[1] < 0) return null
  const t0 = bs[best[0]].t + EDGE
  const t1 = bs[best[1]].t - EDGE
  if (t1 - t0 < 15) return null
  const f0 = Math.round(t0 * tr.fps)
  const f1 = Math.round(t1 * tr.fps)
  const joints: Source['joints'] = {}
  for (const k of Object.keys(tr.joints) as (keyof Source['joints'])[]) joints[k] = tr.joints[k]!.slice(f0, f1)
  return { src: { id: tr.id, fps: tr.fps, frames: f1 - f0, joints }, key, belt: median(bs.slice(best[0], best[1] + 1).map((x) => x.v)), sec: t1 - t0 }
}

const SPEC = new Map<string, Spec>()
const LOADED = new Map<string, Trial | string>()
// 読んで切り出す（読めない・一定のところが短いときは、わけの文）
function trial(key: string): Trial | string {
  if (LOADED.has(key)) return LOADED.get(key)!
  const sp = SPEC.get(key)
  let r: Trial | string = 'ない'
  if (sp) {
    try {
      r = steady(sp.load(), key) ?? 'ベルトの速さが一定の続きが15秒に足りない'
    } catch (e) {
      r = (e as Error).message
    }
  }
  LOADED.set(key, r)
  return r
}

// ---- 上下動を増やす崩し：1歩ずつの上下動を何倍かにする（GaitWatch.second が足した歩の vo を、その歩の時刻で）----
let voGain: (t: number) => number = () => 1
{
  const proto = GaitWatch.prototype as unknown as { second: (peaks: unknown[]) => void }
  const orig = proto.second
  proto.second = function (this: { steps: { t: number; vo: number }[] }, peaks: unknown[]) {
    const n = this.steps.length
    orig.call(this, peaks)
    for (let i = n; i < this.steps.length; i++) this.steps[i].vo *= voGain(this.steps[i].t)
  }
}

// ---- 通す走り ----
type Kind = 'normal' | 'low' | 'high' | 'speed' | 'bounce'
interface Job {
  id: string
  kind: Kind
  parts: [string, number][] // [走り, 秒]。low・high の前後のふつうの走りは、通すときに同じ速さのものを選ぶ（'match'）
  seed: number
  at?: number // 崩し・速さを変えた時刻（LongRun の秒）
  dur?: number // 崩しの長さ（秒）
  gain?: number // 上下動の倍率
  label: string // まとめるときの名前
}
interface Res {
  id: string
  kind: Kind
  label: string
  ok: boolean
  why?: string
  belts?: number[] // つないだ走りのベルトの速さ（m/s）
  cues: { t: number; item: string }[] // LongRun の秒
  runFrom: number
  refAt: number | null // 今日の基準ができた（LongRun の秒）
  end: number // 最後のコマ（LongRun の秒）
  // 1秒ごと（LongRun の秒）：ピッチの下がり・上下動の増え（比べた秒だけ）と、比べなかったわけ（s 速さ・p 歩数・r 基準）、速さの目安の比（基準から）
  pace: [number, number | null, number | null, string, number | null][]
  at?: number
  dur?: number
}

const SPEED_PAIRS: [string, string, string][] = [
  ['rbds', '35', '25'], ['rbds', '45', '35'], ['rbds', '25', '35'], ['rbds', '35', '45'],
  ['riglet', '速い', '楽'], ['riglet', '楽', '速い'],
  ['vh', '3', '278'], ['vh', '333', '3'], ['vh', '4', '333'], ['vh', '5', '4'],
  ['vh', '278', '3'], ['vh', '3', '333'], ['vh', '333', '4'], ['vh', '4', '5'],
]
const NORMAL_CONDS = new Set(['25', '35', '45', '楽', '速い', '278', '3', '333', '4', '5'])
const BOUNCE_GAINS = [1.2, 1.3, 1.4, 1.5]
const BOUNCE_RUNS = 60 // 上下動を増やす走りの本数（ふつうの走りから、データが偏らないように選ぶ）
const CUT_AT = 240 // 崩し・ピッチを変える区間の始まり（今日の基準ができる約180秒のあと）
const CUT_SEC = 120

function jobs(): Job[] {
  const all = [...SPEC.values()]
  const out: Job[] = []
  const normal = all.filter((s) => NORMAL_CONDS.has(s.cond))
  normal.forEach((s, k) => out.push({ id: `n-${s.key}`, kind: 'normal', parts: [[s.key, LONG]], seed: 1000 + k, label: s.dataset }))
  for (const s of all.filter((x) => x.cond === 'lowfreq' || x.cond === 'highfreq')) {
    const k = all.indexOf(s)
    out.push({ id: `${s.cond}-${s.key}`, kind: s.cond === 'lowfreq' ? 'low' : 'high', parts: [['match', CUT_AT], [s.key, CUT_SEC], ['match', LONG - CUT_AT - CUT_SEC]], seed: 2000 + k, at: CUT_AT, dur: CUT_SEC, label: s.cond })
  }
  for (const [ds, a, b] of SPEED_PAIRS) {
    for (const s of all.filter((x) => x.dataset === ds && x.cond === a)) {
      const kb = `${ds}:${s.subject}:${b}`
      if (!SPEC.has(kb)) continue
      out.push({ id: `sp-${s.key}-${b}`, kind: 'speed', parts: [[s.key, 300], [kb, 300]], seed: 3000 + all.indexOf(s), at: 300, label: `${ds} ${a} → ${b}` })
    }
  }
  // 上下動：ふつうの走りから、3つのデータを順に混ぜて BOUNCE_RUNS 本（同じ乱数の種で、崩しの前はふつうの走りと同じ）
  const by = ['rbds', 'riglet', 'vh'].map((d) => normal.filter((s) => s.dataset === d))
  const pick: Spec[] = []
  for (let i = 0; pick.length < BOUNCE_RUNS && i < 200; i++) for (const xs of by) if (xs[i] && pick.length < BOUNCE_RUNS) pick.push(xs[i])
  for (const g of BOUNCE_GAINS) for (const s of pick) out.push({ id: `b${g}-${s.key}`, kind: 'bounce', parts: [[s.key, LONG]], seed: 1000 + normal.indexOf(s), at: CUT_AT, dur: CUT_SEC, gain: g, label: `×${g}` })
  return out
}

// low・high の前後に入れる、同じ人の同じ速さのふつうの走り
function matchOf(key: string): Trial | null {
  const t = trial(key)
  if (typeof t === 'string') return null
  const [ds, subj] = key.split(':')
  let best: Trial | null = null
  let gap = Infinity
  for (const c of ['278', '3', '333', '4', '5']) {
    const u = trial(`${ds}:${subj}:${c}`)
    if (typeof u === 'string') continue
    const g = Math.abs(u.belt - t.belt) / t.belt
    if (g < gap) [best, gap] = [u, g]
  }
  return gap <= MATCH ? best : null
}

// アプリのコーチに通す（sim/overstride.sim.ts の coachRun と同じ。アプリと同じく、要らないと言われたコマは骨格を取らずに時間だけ進める）
function runJob(j: Job): Res {
  const base: Res = { id: j.id, kind: j.kind, label: j.label, ok: false, cues: [], runFrom: 0, refAt: null, end: 0, pace: [], at: j.at, dur: j.dur }
  const parts: [Trial, number][] = []
  for (const [k, sec] of j.parts) {
    const t = k === 'match' ? matchOf(j.parts[1][0]) : trial(k)
    if (!t || typeof t === 'string') return { ...base, why: !t ? '同じ速さのふつうの走りがない' : t }
    parts.push([t, sec])
  }
  const run = new LongRun()
  try {
    parts.forEach(([tr, sec], k) => run.append(tr.src, sec, j.seed * 7 + k))
  } catch (e) {
    return { ...base, why: (e as Error).message }
  }
  const frames = filmFrames((t) => run.at(t), 0, run.duration, { timing: 'log', seed: 777 + j.seed })
  voGain = j.gain ? (t) => (t >= j.at! && t < j.at! + j.dur! ? j.gain! : 1) : () => 1
  const coach = new Coach({ pause: false })
  const md = new MotionDetector()
  let lastMoving = false
  let runFrom = -1
  let refAt: number | null = null
  for (const { t, f } of frames as { t: number; f: Frame }[]) {
    if (coach.state === 'running' && !coach.wantsDetail()) coach.update({ t, present: true, moving: lastMoving })
    else {
      lastMoving = md.update(f, t)
      coach.update({ t, present: true, moving: lastMoving, m: measure(f), frame: f })
    }
    if (runFrom < 0 && coach.state === 'running') runFrom = t - coach.active
    if (refAt === null && coach.leanRef) refAt = t
  }
  voGain = () => 1
  const s = coach.finish()
  const r2 = (x: number) => Math.round(x * 100) / 100
  return {
    ...base,
    ok: true,
    belts: parts.map(([tr]) => r2(tr.belt)),
    cues: s.cues.filter((c) => !c.lead).map((c) => ({ t: r2(runFrom + c.t), item: c.item })),
    runFrom: r2(runFrom),
    refAt: refAt === null ? null : r2(refAt),
    end: r2(frames[frames.length - 1].t),
    pace: s.samples.map((x) => [Math.round(runFrom + x.t), x.pace?.drop ?? null, x.pace?.rise ?? null, x.pace?.hold?.[0] ?? (x.pace ? '' : '-'), x.pace?.sv ?? null]),
  }
}

// ---- まとめの道具 ----
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '—')
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '—')
const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '—')
const q = (xs: number[], u: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.floor(u * s.length))] : NaN
}
const per10 = (n: number, sec: number) => (sec > 0 ? (n / sec) * 600 : NaN)
const cuesOf = (r: Res, item: string, from = -Infinity, to = Infinity) => r.cues.filter((c) => c.item === item && c.t >= from && c.t < to)

// ---- 自分の記録 ----
interface LogRes {
  file: string
  min: number // 走った分
  level: string
  full: boolean
  cues: { min: number; item: string; section?: string }[] // 走り出してからの分
  judged: number // ピッチを比べた秒の割合（走り出しから）
  drops: number[] // 比べた秒のピッチの下がり
  rises: number[]
  slow?: { name: string; drop: number | null; cue: number | null }[] // 「ピッチを落とす」区間：区間の終わりまでのいちばん大きい下がりと、声が出た秒（区間の始まりから）
}

function logRuns(): LogRes[] {
  if (!existsSync(RUNS_DIR)) return []
  const files = readdirSync(RUNS_DIR).filter((f) => /^rfc-\d{8}-\d{4}_log-\d+\.json$/.test(f)).sort()
  const drills = readdirSync(RUNS_DIR).filter((f) => /^drill-.*\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(RUNS_DIR, f), 'utf8')) as Drill)
  const out: LogRes[] = []
  for (const f of files) {
    const data = JSON.parse(readFileSync(join(RUNS_DIR, f), 'utf8'))
    const log = data.log ?? data
    const s = data.session as Session | undefined
    if (!s || s.durationSec < 120 || !log.rows?.length) continue
    // 撮ったときのレベルの線で、すべての項目を見る（ピッチ・上下動は、どのレベルでも同じ線）
    applyStrictness(s.focus?.level ?? 'intermediate')
    // 同じときの Mac の区間の記録（始まりが15分以内）。あれば、ジャンプで時計を合わせ、ジョグからだけ通す（前の歩きで基準を作らないため）
    const dr = drills.find((d) => Math.abs(d.startedAt - log.startedAt) < 15 * 60e3)
    let off = 0
    let fromMs: number | undefined
    if (dr?.jumpAt) {
      const jp = findJump(data, dr.jumpAt)
      if (jp) off = jp.T - dr.jumpAt
      const jog = dr.sections.find((x) => x.kind === 'speedup' || x.kind === 'normal')
      if (jog?.start) fromMs = jog.start + off
    }
    const running = log.columns.includes('by') && RUNNING.inPlaceForTesting === false ? 'steps' : 'logged'
    const r = replayCamera(data, { items: 'all', thin: true, setup: 'logged', running, ...(fromMs !== undefined ? { fromMs } : {}) })
    const start = r.runStartT ?? log.startedAt
    const secs = r.secs ?? []
    const judgedSecs = secs.filter((x) => x.pace?.drop !== undefined)
    const sectionAt = (T: number) => dr?.sections.find((x) => x.start !== undefined && x.end !== undefined && T - off >= x.start && T - off < x.end)?.name
    const cues = r.events.flatMap((e) => {
      // ピッチの知らせは、毎回メトロノームを鳴らす（言葉は初めだけ）ので、鳴らし始めで数える
      const item = e.text === 'tone:on:pitch' ? 'pitch' : e.text === CUE.bounce ? 'bounce' : null
      return item ? [{ min: Math.round(((e.T - start) / 60e3) * 10) / 10, item, section: sectionAt(e.T) }] : []
    })
    const slow = dr?.sections
      .filter((x) => x.key === 'slow' && x.start !== undefined && x.end !== undefined)
      .map((x) => {
        const inS = secs.filter((y) => y.T >= x.start! + off && y.T < x.end! + off + 20e3 && y.pace?.drop !== undefined).map((y) => y.pace!.drop!)
        const c = r.events.find((e) => e.text === 'tone:on:pitch' && e.T >= x.start! + off && e.T < x.end! + off + 20e3)
        return { name: x.name, drop: inS.length ? Math.max(...inS) : null, cue: c ? Math.round((c.T - x.start! - off) / 1000) : null }
      })
    out.push({
      file: f.slice(0, 17),
      min: Math.round((s.durationSec / 60) * 10) / 10,
      level: s.focus?.level ?? '—',
      full: !!log.full,
      cues,
      judged: secs.length ? judgedSecs.length / secs.length : 0,
      drops: judgedSecs.map((x) => x.pace!.drop!),
      rises: judgedSecs.filter((x) => x.pace!.drop! <= GAIT_DRIFT.bounceGate).map((x) => x.pace!.rise!),
      ...(slow?.length ? { slow } : {}),
    })
  }
  applyStrictness()
  return out
}
interface Drill {
  startedAt: number
  jumpAt?: number
  sections: { key: string; kind: string; name: string; start?: number; end?: number }[]
}

describe.skipIf(!ANY)('カメラ版のピッチ・上下動の声（仮想実験）', () => {
  it('ふつうの走り・ピッチを下げる・上下動を増やす・速さを変える・自分の記録', () => {
    const saved = { ...GAIT_DRIFT.say }
    // GAIT_COACH_SET=speedTol=0.12,window=20 で、GAIT_DRIFT の数字を変えて試せる（ためし用。結果のファイルの数字もその値になる。戻さないので1回ごとに動かす）
    for (const kv of process.env.GAIT_COACH_SET?.split(',') ?? []) {
      const [k, v] = kv.split('=')
      if (typeof (GAIT_DRIFT as Record<string, unknown>)[k] !== 'number') throw new Error(`GAIT_DRIFT.${k} は数ではありません`)
      ;(GAIT_DRIFT as Record<string, unknown>)[k] = Number(v)
    }
    GAIT_DRIFT.say.pitch = true
    GAIT_DRIFT.say.bounce = true
    try {
      for (const s of specs()) SPEC.set(s.key, s)
      const list = jobs()
      if (CACHE) mkdirSync(CACHE, { recursive: true })
      // ファイル名：日本語の条件の名前（楽・速い）は別の字に（同じ名前にまとめてしまわないように）
      const cached = (j: Job) => (CACHE ? join(CACHE, `${j.id.replace(/楽/g, 'easy').replace(/速い/g, 'fast').replace(/[^\w.-]+/g, '_')}.json`) : null)
      // GAIT_COACH_PART=logs なら、自分の記録だけ通す（ためし用。結果のファイルは書かない）
      const onlyLogs = process.env.GAIT_COACH_PART === 'logs'
      // GAIT_COACH_KINDS=normal,low,speed で、通す走りの種類をしぼれる（数字を試すとき。結果も、しぼった分だけになる）
      const kinds = process.env.GAIT_COACH_KINDS?.split(',')
      const pick = kinds ? list.filter((j) => kinds.includes(j.kind)) : list
      const mine = onlyLogs ? [] : SHARD ? pick.filter((_, i) => i % SHARD[1] === SHARD[0]) : pick
      const res: Res[] = []
      const t0 = Date.now()
      mine.forEach((j, i) => {
        const p = cached(j)
        if (p && existsSync(p)) {
          res.push(JSON.parse(readFileSync(p, 'utf8')))
          return
        }
        const r = runJob(j)
        if (p) writeFileSync(p, JSON.stringify(r))
        res.push(r)
        if (i % 10 === 0) console.log(`${i}/${mine.length} ${Math.round((Date.now() - t0) / 1000)}秒`)
      })
      if (SHARD) return
      const logs = logRuns()
      if (onlyLogs) {
        writeFileSync(OUT, report(res, logs, saved).slice(-logs.length - 12).join('\n') + '\n')
        return
      }
      writeFileSync(OUT, report(res, logs, saved).join('\n') + '\n')
      expect(res.some((r) => r.ok)).toBe(true)
    } finally {
      Object.assign(GAIT_DRIFT.say, saved)
    }
  })
})

function report(res: Res[], logs: LogRes[], app: { pitch: boolean; bounce: boolean }): string[] {
  const L: string[] = []
  const p = (s = '') => L.push(s)
  const ok = res.filter((r) => r.ok)
  const of = (k: Kind) => ok.filter((r) => r.kind === k)
  p('# カメラ版のピッチ・上下動を声にできるか（仮想実験 sim/gait-coach.sim.ts）')
  p()
  p(
    `研究データ（RBDS・Riglet・Van Hooren）の走りの、ベルトの速さが一定のところだけを、LongRun で10分にのばし、実機の記録のコマの間隔（平均毎秒12.5コマ）の仮想のスマホ（真横・1.2m・高さ80cm・超広角）で映して、` +
      `アプリと同じ間引き（安定して走っている間は10秒のうち3秒だけ骨格を取る）でコーチ（coach.ts）に通した。ピッチ・上下動は声にしたとして（GAIT_DRIFT.say）、ほかの項目もいつもどおり見る。仮想のランナーは声を聞いても直さない。`,
  )
  p(
    `いまの数字：窓 ${GAIT_DRIFT.window}秒（歩 ${GAIT_DRIFT.minSteps}以上）、基準の歩 ${GAIT_DRIFT.refSteps}以上、1歩の長さは窓の中央値の ${GAIT_DRIFT.stepLo}〜${GAIT_DRIFT.stepHi}倍の歩の平均、比べない秒（歩数で走っていない・速さの見張りが外れた・窓の速さの目安が基準から ±${Math.round(GAIT_DRIFT.speedTol * 100)}% を越えた・基準をため直している）のあと ${GAIT_DRIFT.after}秒は比べない、` +
      `上下動はピッチの下がりが ${GAIT_DRIFT.bounceGate}% 以下の秒だけ。線：ピッチの下がり ${LIMITS.pitch.cue}%・上下動の増え ${LIMITS.bounce.cue}%（どちらも6秒の平均が越え、1秒ごとの値が3秒続いたとき）。`,
  )
  p(`アプリで声にしているのは：${[app.pitch ? 'ピッチ' : '', app.bounce ? '上下動' : ''].filter(Boolean).join('・') || 'なし'}（params.ts の GAIT_DRIFT.say。ここでは両方を声にしたとして数えた）。`)
  const bad = res.filter((r) => !r.ok)
  p(`通した走り ${ok.length}本（通せなかった ${bad.length}本：印が欠けた・ベルトの速さが一定の続きが15秒に足りない・同じ速さのふつうの走りがない）。`)
  p()

  // ① ふつう
  p('## ① ふつうの走り（10分）の外れた声')
  p()
  p('「比べた秒」は、今日の基準ができてからの秒のうち、ピッチを基準と比べた秒の割合。1秒の値は比べた秒の、窓の値の基準からの変化。')
  p()
  p('| 走り | 本数 | ピッチの声（10分あたり） | 声が出た走り | 上下動の声（10分あたり） | 声が出た走り | 比べた秒 | ピッチの下がり 上から5%・1%・最大 | 上下動の増え 上から5%・1%・最大 |')
  p('|---|---|---|---|---|---|---|---|---|')
  const groups: [string, (r: Res) => boolean][] = [
    ['RBDS 秒速2.5・3.5・4.5m', (r) => r.label === 'rbds'],
    ['Riglet 楽・速い', (r) => r.label === 'riglet'],
    ['Van Hooren 5つの速さ', (r) => r.label === 'vh'],
    ['すべて', () => true],
  ]
  for (const [label, f] of groups) {
    const xs = of('normal').filter(f)
    if (!xs.length) continue
    const sec = xs.reduce((a, r) => a + (r.end - r.runFrom), 0)
    const nP = xs.reduce((a, r) => a + cuesOf(r, 'pitch').length, 0)
    const nB = xs.reduce((a, r) => a + cuesOf(r, 'bounce').length, 0)
    const after = xs.flatMap((r) => r.pace.filter((x) => r.refAt !== null && x[0] >= r.refAt))
    const jd = after.filter((x) => x[1] !== null)
    const drops = jd.map((x) => x[1]!)
    const rises = jd.filter((x) => x[1]! <= GAIT_DRIFT.bounceGate && x[2] !== null).map((x) => x[2]!)
    p(
      `| ${label} | ${xs.length} | ${f2(per10(nP, sec))} | ${xs.filter((r) => cuesOf(r, 'pitch').length).length} / ${xs.length} | ${f2(per10(nB, sec))} | ${xs.filter((r) => cuesOf(r, 'bounce').length).length} / ${xs.length} | ` +
        `${pc(jd.length / Math.max(1, after.length))} | ${f1(q(drops, 0.95))}・${f1(q(drops, 0.99))}・${f1(Math.max(...drops))}% | ${f1(q(rises, 0.95))}・${f1(q(rises, 0.99))}・${f1(Math.max(...rises))}% |`,
    )
  }
  p()
  p('ほかの項目（姿勢・着地）の声は数えていない（研究データの頭・上体の印はアプリの点と違うので、それぞれの仮想実験で見ている）。')
  p()

  // ② ピッチを変える
  p(`## ② 同じ速さでピッチを変える（Van Hooren。走り出して ${CUT_AT}秒から ${CUT_SEC}秒）`)
  p()
  p('前後は、同じ人の、ベルトの速さが ±4% で合うふつうの走り。「声が出た」は区間の始まりから終わって20秒までにピッチの声が出た走り。「区間の前」はその前の外れた声。')
  p()
  p('| 走り | 本数 | ピッチの声が出た | 区間から声までの秒（中央・いちばん遅い） | 区間の中の上下動の声 | 区間の前の声（ピッチ・上下動） | 区間の中のピッチの下がりの真ん中 |')
  p('|---|---|---|---|---|---|---|')
  for (const k of ['low', 'high'] as Kind[]) {
    const xs = of(k)
    if (!xs.length) continue
    const dl = xs.flatMap((r) => {
      const c = cuesOf(r, 'pitch', r.at!, r.at! + r.dur! + 20)[0]
      return c ? [c.t - r.at!] : []
    })
    const inB = xs.reduce((a, r) => a + cuesOf(r, 'bounce', r.at!, r.at! + r.dur! + 20).length, 0)
    const pre = xs.reduce((a, r) => a + cuesOf(r, 'pitch', -Infinity, r.at!).length + cuesOf(r, 'bounce', -Infinity, r.at!).length, 0)
    const md = median(xs.map((r) => median(r.pace.filter((x) => x[0] >= r.at! + GAIT_DRIFT.window && x[0] < r.at! + r.dur! && x[1] !== null).map((x) => x[1]!))))
    p(`| ${k === 'low' ? 'ピッチを下げる（lowfreq）' : 'ピッチを上げる（highfreq）'} | ${xs.length} | ${k === 'low' ? `${dl.length} / ${xs.length}（${pc(dl.length / xs.length)}）` : `${dl.length} / ${xs.length}（外れた声）`} | ${dl.length ? `${Math.round(median(dl))}・${Math.round(Math.max(...dl))}` : '—'} | ${inB} | ${pre} | ${f1(md)}% |`)
  }
  const low = of('low')
  if (low.length) {
    const miss = low.filter((r) => !cuesOf(r, 'pitch', r.at!, r.at! + r.dur! + 20).length)
    const dropOf = (r: Res) => median(r.pace.filter((x) => x[0] >= r.at! + GAIT_DRIFT.window && x[0] < r.at! + r.dur! && x[1] !== null).map((x) => x[1]!))
    p()
    p(`- 声が出なかった走りの、区間の中のピッチの下がりの真ん中：${miss.map((r) => `${f1(dropOf(r))}%`).join('・') || 'なし'}（線は ${LIMITS.pitch.cue}%）`)
  }
  p()

  // ③ 上下動
  p(`## ③ 上下動を増やす（ふつうの走りの、走り出して ${CUT_AT}秒から ${CUT_SEC}秒、1歩ずつの上下動を何倍かに）`)
  p()
  p('| 倍率 | 本数 | 上下動の声が出た | 区間から声までの秒（中央） | 区間の前の上下動の声 |')
  p('|---|---|---|---|---|')
  for (const g of BOUNCE_GAINS) {
    const xs = of('bounce').filter((r) => r.label === `×${g}`)
    if (!xs.length) continue
    const hit = xs.flatMap((r) => {
      const c = cuesOf(r, 'bounce', r.at!, r.at! + r.dur! + 20)[0]
      return c ? [c.t - r.at!] : []
    })
    const pre = xs.reduce((a, r) => a + cuesOf(r, 'bounce', -Infinity, r.at!).length, 0)
    p(`| ×${g}（+${Math.round((g - 1) * 100)}%） | ${xs.length} | ${hit.length} / ${xs.length}（${pc(hit.length / xs.length)}） | ${hit.length ? Math.round(median(hit)) : '—'} | ${pre} |`)
  }
  p()

  // ④ 速さを変える
  p('## ④ ベルトの速さを変えただけ（同じ人の2つの速さを、300秒でつなぐ）')
  p()
  p('「見張りが外れた」は、変えたあとにピッチを速さの見張りで止めた秒があった走り（landing.ts の SpeedGuard）。声は、変えたあとの300秒に出たもの（すべて外れた声）。')
  p()
  p('| 変え方 | 本数 | ベルトの速さの比（真ん中） | 見張りが外れた | ピッチの声 | 声が出た走り | 上下動の声 | 声が出た走り |')
  p('|---|---|---|---|---|---|---|---|')
  const sp = of('speed')
  for (const label of [...new Set(sp.map((r) => r.label))]) {
    const xs = sp.filter((r) => r.label === label)
    const ratio = median(xs.map((r) => r.belts![1] / r.belts![0] - 1))
    const flagged = xs.filter((r) => r.pace.some((x) => x[0] >= r.at! && x[3] === 's')).length
    const nP = xs.reduce((a, r) => a + cuesOf(r, 'pitch', r.at!).length, 0)
    const nB = xs.reduce((a, r) => a + cuesOf(r, 'bounce', r.at!).length, 0)
    p(
      `| ${label.replace(/^rbds /, 'RBDS 秒速').replace(/^riglet /, 'Riglet ').replace(/^vh /, 'VH 秒速')} | ${xs.length} | ${ratio >= 0 ? '+' : ''}${pc(ratio)} | ${flagged} / ${xs.length} | ${nP} | ${xs.filter((r) => cuesOf(r, 'pitch', r.at!).length).length} / ${xs.length} | ${nB} | ${xs.filter((r) => cuesOf(r, 'bounce', r.at!).length).length} / ${xs.length} |`,
    )
  }
  {
    const sec = sp.reduce((a, r) => a + (r.end - r.at!), 0)
    const nP = sp.reduce((a, r) => a + cuesOf(r, 'pitch', r.at!).length, 0)
    const nB = sp.reduce((a, r) => a + cuesOf(r, 'bounce', r.at!).length, 0)
    p()
    p(`変えたあとの声は、${sp.length}本・${Math.round(sec / 60)}分で ピッチ ${nP}回（10分あたり ${f2(per10(nP, sec))}）・上下動 ${nB}回（${f2(per10(nB, sec))}）。`)
  }
  p()

  // ⑤ 自分の記録
  p('## ⑤ 自分の記録（カメラ版、トレッドミル）に通し直す')
  p()
  if (!logs.length) p(`記録がない（${RUNS_DIR}）。`)
  else {
    p('撮ったときのレベルの線で、すべての項目を見るとして、声にしたピッチ・上下動を通した（全コマ記録はアプリと同じ間引きに通し直した。間引いて撮った記録は、撮ったときに骨格を取った分だけ）。Mac の区間の記録がある走りは、声の出た区間の名前を付けた。')
    p()
    p('| 記録 | 分 | レベル | 全コマ | ピッチを比べた秒 | ピッチの下がり 上から5%・最大 | 上下動の増え 上から5%・最大 | ピッチの声（分：区間） | 上下動の声 |')
    p('|---|---|---|---|---|---|---|---|---|')
    for (const r of logs) {
      const c = (item: string) => r.cues.filter((x) => x.item === item).map((x) => `${x.min}${x.section ? `：${x.section}` : ''}`).join('、') || 'なし'
      p(`| ${r.file} | ${r.min} | ${r.level} | ${r.full ? 'はい' : ''} | ${pc(r.judged)} | ${f1(q(r.drops, 0.95))}・${f1(Math.max(...r.drops))}% | ${f1(q(r.rises, 0.95))}・${f1(Math.max(...r.rises))}% | ${c('pitch')} | ${c('bounce')} |`)
    }
    const tot = logs.reduce((a, r) => a + r.min, 0)
    p()
    p(`合わせて ${Math.round(tot)}分で、ピッチの声 ${logs.reduce((a, r) => a + r.cues.filter((x) => x.item === 'pitch').length, 0)}回・上下動の声 ${logs.reduce((a, r) => a + r.cues.filter((x) => x.item === 'bounce').length, 0)}回（区間の名前のない声と「ふつう」の区間の声は外れた声）。`)
    for (const r of logs.filter((x) => x.slow)) for (const s of r.slow!) p(`- ${r.file} の「${s.name}」：区間の中（終わって20秒まで）のピッチの下がりのいちばん大きい値 ${s.drop === null ? '比べた秒なし' : `${f1(s.drop)}%`}、ピッチの声 ${s.cue === null ? 'なし' : `区間の始まりから ${s.cue}秒`}`)
  }
  return L
}
