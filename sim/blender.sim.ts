// 仮想実験（Blender の体で、腰スマホの値が「印から」と同じになるか）
//   いまの腰スマホの仮想実験（sim/phone.sim.ts）は、研究データ（RBDS）の骨盤の印から仮想のスマホの値を作っている。
//   これから崩れた走り（腰落ち・弾む・足を前に出しすぎる）を作るため、3Dの人の体（MakeHuman の体を MPFB で作る、CC0）を Blender で
//   研究データの走りどおりに動かす（sim/blender-data.ts → sim/blender/body.py）。ここでは、その体の腰に付けたスマホの点の動きを、
//   phone.sim.ts と同じ道（phone-data.ts の virtualPhone → アプリの estimate・hipSink）に通し、印から作った値と比べる。
//   比べる道（同じ走り・同じ雑音の種）：
//     印      ：phone.sim.ts と同じ。左右の PSIS の印の真ん中（皮膚の上の印なので、骨盤の硬い動きから数 mm ずれて動く）
//     剛体    ：直立の左右の PSIS の真ん中を、骨盤の印の集まりの硬い動きで運んだ点（TypeScript だけで計算。Blender は通らない）
//     Blender ：Blender の骨盤の骨に付けた点（剛体と同じ点のはず。Blender の骨の置き方・書き出しの誤差を見る）
//     骨に付けた点を皮膚の頂点の場所へ：Blender の骨に付けた点を、下の皮膚の頂点の立った形での場所へずらしたもの（TypeScript で計算）。
//              皮膚の点との差を、付ける場所のちがいと、皮膚の頂点が骨盤以外の骨の重みで動くぶんに分けるため
//     皮膚    ：Blender の体の表面の、腰の後ろにいちばん近い頂点（体の皮膚は骨盤・腰・太ももの骨に引っぱられて動く）
//     皮膚の面：その頂点から半径 3cm の頂点の平均（スマホは面で当たるので）
//   向きは、どの道も骨盤の向き（印は phone-data.ts の骨盤、Blender の道は Blender の骨盤の骨）。正解は phone.sim.ts と同じ（床反力と、その点の高さ）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender.sim.ts（結果は sim/result-blender-phone.md）
//   BLENDER_BIN：Blender（既定 /Applications/Blender.app/Contents/MacOS/Blender。MPFB 2.0.18 を入れておく）
//   BLENDER_DIR：Blender の書き出し・.blend・静止画の置き場所（既定 ~/Developer/research-data/blender。リポジトリには置かない）。
//     同じ入力の書き出しが runs/ にあれば、Blender を動かし直さない（1本 約10秒。84本で Blender を動かし直すと約30分、書き出しがあれば数分）
//   BLENDER_RUNS：走りの組（例 RBDS002/35,RBDS003/35。all で phone.sim.ts と同じ 28人×3つの速さ。既定 all）
//   BLENDER_RENDER：静止画を描く走り（例 RBDS002/35。.blend も保存する）。描いた画像は BLENDER_PNG（既定 BLENDER_DIR/png）
import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { bodyJob, jobHash, readBodyOut, runFromPoint } from './blender-data'
import { deviceToBody, heightOf, loadForces, motionOf, smoothRun, stepTruths, virtualPhone, type Forces, type PelvisRun, type PhoneOpts, type Place, type StepTruth } from './phone-data'
import { RUNNING } from '../src/core/params'
import { dutyOf } from '../src/modes/phone/analyzer'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, type Estimate, type PhoneMeasure } from '../src/modes/phone/signal'
import { hipSink, type SinkEst } from '../src/modes/phone/sink'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const PNG = process.env.BLENDER_PNG ?? join(DIR, 'png')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-phone.md'
const RUNS = process.env.BLENDER_RUNS ?? 'all'
const RENDER = (process.env.BLENDER_RENDER ?? '').split(',').filter(Boolean)
const SCRIPT = 'sim/blender/body.py'

// phone.sim.ts と同じ決めごと（そちらの説明を見る）
const CUT = 15
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
const BASE = deviceToBody([90, 0, -90])
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } }
const SPEEDS = ['25', '35', '45']

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const sd = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
const med = (a: number[]) => q(a, 0.5)
// 大きな配列でも使えるいちばん大きい値（Math.max(...a) は 38万コマで呼び出しの深さを越えた）
const maxOf = (a: ArrayLike<number>) => {
  let m = -Infinity
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]
  return m
}
const minOf = (a: ArrayLike<number>) => -maxOf(Array.from(a, (x) => -x))
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const sg = (x: number, d: number) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(d) : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

// ---- アプリに通す（phone.sim.ts の windowsOf・truthIn と同じ窓の切り方・正解） ----
interface WinTruth {
  cadence: number
  eff: number
  effDuty: number
  contact: number
  brake: number
  bounce: number
  sink: number
}
function truthIn(steps: StepTruth[], t0: number, t1: number): WinTruth | null {
  const s = steps.filter((x) => x.on >= t0 && x.next <= t1)
  if (s.length < 3 || s.some((x) => x.step < 0.2 || x.step > 0.6)) return null
  return {
    cadence: 60 / mean(s.map((x) => x.step)),
    eff: mean(s.map((x) => x.eff)) * 1000,
    effDuty: mean(s.map((x) => x.eff / x.step)),
    contact: mean(s.map((x) => x.contact)) * 1000,
    brake: mean(s.map((x) => x.brake)),
    bounce: mean(s.map((x) => x.bounce)),
    sink: med(s.map((x) => x.sink)),
  }
}
interface Win {
  e: Estimate | null
  s: SinkEst | null
  tr: WinTruth | null
}
function windowsOf(ms: PhoneMeasure[], steps: StepTruth[]): Win[] {
  const out: Win[] = []
  let a = 0
  let b = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a].t > PHONE.window) a++
    const buf = ms.slice(a, b)
    const est = estimate(buf)
    const e = isRunning(est, RUNNING.runSpm) ? est : null
    out.push({ e, s: e ? hipSink(buf) : null, tr: truthIn(steps, end - PHONE.window, end) })
  }
  return out
}
interface Item {
  key: string
  name: string
  unit: string
  d: number
  est: (w: Win) => number | null
  tru: keyof WinTruth
  tolKey: string // result-phone.md のまとめの表の行（付け直しのずれ）
}
const ITEMS: Item[] = [
  { key: 'cadence', name: 'ピッチ', unit: '歩/分', d: 2, est: (w) => w.e?.cadence ?? null, tru: 'cadence', tolKey: 'ピッチ（cadence）' },
  { key: 'eff', name: '有効接地時間', unit: 'ms', d: 1, est: (w) => w.e?.contactMs ?? null, tru: 'eff', tolKey: '接地の割合（有効接地時間 ÷ 1歩の時間）' },
  { key: 'duty', name: '接地の割合', unit: '', d: 4, est: (w) => (w.e ? dutyOf(w.e) : null), tru: 'effDuty', tolKey: '接地の割合（有効接地時間 ÷ 1歩の時間）' },
  { key: 'bounce', name: '上下動', unit: 'cm', d: 2, est: (w) => w.e?.bounceCm ?? null, tru: 'bounce', tolKey: '上下動（bounceCm）' },
  { key: 'braking', name: 'ブレーキ', unit: 'm/s', d: 3, est: (w) => w.e?.brakingMs ?? null, tru: 'brake', tolKey: 'ブレーキ（brakingMs。ジャイロで向きを直した値）' },
  { key: 'sink', name: '腰の沈み込み', unit: 'cm', d: 2, est: (w) => w.s?.sinkCm ?? null, tru: 'sink', tolKey: '腰の沈み込み（sinkCm）' },
]
interface Agg {
  est: Record<string, number>
  tru: Record<string, number>
}
function agg(wins: Win[]): Agg {
  const o: Agg = { est: {}, tru: {} }
  for (const it of ITEMS) {
    const ps = wins.map((w) => [it.est(w), w.tr ? w.tr[it.tru] : null]).filter((p): p is [number, number] => p[0] !== null && p[1] !== null && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    o.est[it.key] = ps.length ? mean(ps.map((p) => p[0])) : NaN
    o.tru[it.key] = ps.length ? mean(ps.map((p) => p[1])) : NaN
  }
  return o
}
// 1つの道：骨盤の向きと点の動きから、仮想のスマホの値を作り、アプリに通す
function through(run: PelvisRun, F: Forces, seed: number): Agg {
  const sm = smoothRun(run, CUT)
  const steps = stepTruths(F, heightOf(run, BACK), run.fps, motionOf(sm, BACK))
  const v = virtualPhone(sm, BACK, BASE, { ...NOISE, seed })
  return agg(windowsOf(v.ms, steps))
}

// 合っているかの目安：result-phone.md の「付け直しのずれ」（同じ走りで、付け方を向き ±20°・位置 数 cm 変えたときの値のばらつき）。
// 付け方のちがいで動く幅より小さければ、体の作り方のちがいは結果を変えない、とみなす。割合（%）か、m/s
function tolerances(): Record<string, { pct: number } | { abs: number }> {
  const out: Record<string, { pct: number } | { abs: number }> = {}
  const p = 'sim/result-phone.md'
  if (!existsSync(p)) return out
  for (const l of readFileSync(p, 'utf8').split('\n')) {
    const c = l.split('|').map((x) => x.trim())
    if (c.length < 12) continue
    const last = c[c.length - 2]
    const m = last.match(/^([\d.]+)(%| m\/s)$/)
    if (m) out[c[1]] = m[2] === '%' ? { pct: Number(m[1]) } : { abs: Number(m[1]) }
  }
  return out
}

interface RunOut {
  id: string
  speed: string
  a: Record<'marker' | 'rigid' | 'blender' | 'atSkin' | 'skin' | 'patch', Agg>
  meta: Record<string, unknown>
  rawRigidMm: number[] // 印の点と剛体の点の差（mm、コマごと）
  blenderRigidUm: number // Blender の点と剛体の点の差のいちばん大きいもの（µm）
  rotDeg: number // Blender の骨盤の向きと、印の骨盤の向きの差のいちばん大きいもの（度。平均の向きをそろえたあと）
  joint: Record<string, number> // 関節の差（Blender − データ、mm の真ん中）
  floor: { stance: number[]; min: number } // 接地中の、低いほうの足の体の底の高さ − 床（cm）
  dropped: string[]
  hipWidth: { rig: number; data: number }
  seconds: number
  cached: boolean
}

function blenderRun(id: string, sp: string): { out: ReturnType<typeof readBodyOut>; job: ReturnType<typeof bodyJob>; cached: boolean } {
  const body = bodyJob(RBDS!, id, sp)
  const script = readFileSync(SCRIPT, 'utf8')
  const hash = jobHash(body.job, script)
  const runs = join(DIR, 'runs')
  mkdirSync(runs, { recursive: true })
  const base = join(runs, `${id}T${sp}-${hash}`)
  const render = RENDER.includes(`${id}/${sp}`)
  const blend = join(DIR, 'blend', `${id}T${sp}.blend`)
  let cached = existsSync(base + '.json') && existsSync(base + '.bin') && (!render || existsSync(blend))
  if (!cached) {
    const jobFile = join(DIR, 'jobs', `${id}T${sp}.json`)
    mkdirSync(join(DIR, 'jobs'), { recursive: true })
    if (render) mkdirSync(join(DIR, 'blend'), { recursive: true })
    writeFileSync(jobFile, JSON.stringify(body.job))
    const log = execFileSync(BIN, ['-b', '--python', SCRIPT, '--', jobFile, base, ...(render ? [blend] : [])], { encoding: 'utf8', maxBuffer: 64 << 20 })
    rmSync(jobFile)
    if (!log.includes('BODY_OK')) throw new Error(`${id} ${sp}：Blender が最後まで動きませんでした\n${log.slice(-2000)}`)
    // 古い指紋の書き出しを消す
    for (const f of readdirSync(runs)) if (f.startsWith(`${id}T${sp}-`) && !f.startsWith(`${id}T${sp}-${hash}`)) rmSync(join(runs, f))
    cached = false
  }
  if (render) {
    const frames = [0, 15, 30, 45, 60].map((d) => 1501 + d).join(',')
    execFileSync(BIN, ['-b', blend, '--python', 'sim/blender/render.py', '--', PNG, String(body.job.floorZ), frames], { encoding: 'utf8', maxBuffer: 64 << 20 })
  }
  return { out: readBodyOut(base), job: body, cached }
}

function oneRun(id: string, sp: string): RunOut {
  const subj = Number(id.slice(4))
  const seed = subj * 10 + SPEEDS.indexOf(sp) + 1 // phone.sim.ts と同じ雑音の種
  const { out, job, cached } = blenderRun(id, sp)
  const { run, psisRigid } = job
  const F = loadForces(RBDS!, id, sp)
  const rot = out.mat('pelvis')
  // 骨盤の骨に付けた点を、皮膚の頂点の場所（立った形で）にずらしたもの。皮膚の点との差を「場所のちがい」と「皮膚の動き」に分けるため
  const off = (out.meta.skinOffsetM as number[]).map((v, k) => v + job.job.psisRest[k])
  const PR = job.job.pelvisRot
  const HM = job.job.hjcMid
  const atSkin: V3[] = Array.from({ length: run.frames }, (_, f) =>
    [0, 1, 2].map((r) => HM[3 * f + r] + PR[9 * f + 3 * r] * off[0] + PR[9 * f + 3 * r + 1] * off[1] + PR[9 * f + 3 * r + 2] * off[2]) as V3)
  const a = {
    marker: through(run, F, seed),
    rigid: through(runFromPoint(psisRigid, run.R, run.fps), F, seed),
    blender: through(runFromPoint(out.v3('rigid'), rot, run.fps), F, seed),
    skin: through(runFromPoint(out.v3('skin'), rot, run.fps), F, seed),
    patch: through(runFromPoint(out.v3('patch'), rot, run.fps), F, seed),
    atSkin: through(runFromPoint(atSkin, rot, run.fps), F, seed),
  }
  const raw = run.pos['R.PSIS'].map((p, f) => p.map((v, k) => (v + run.pos['L.PSIS'][f][k]) / 2) as V3)
  const dist = (p: V3, r: V3) => Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2])
  const bl = out.v3('rigid')
  // 向きの差：Blender の骨盤の骨の向きを平均でそろえたもの（runFromPoint の R）と、印の骨盤の向き（run.R）
  const Rb = runFromPoint(bl, rot, run.fps).R
  const rotDeg = maxOf(Rb.map((R, f) => {
    const S = run.R[f]
    let tr = 0
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) tr += R[i][k] * S[i][k]
    return (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI
  }))
  const joint: Record<string, number> = {}
  const J = job.job.joints
  for (const [col, key] of [['kneeR', 'kneeR'], ['kneeL', 'kneeL'], ['ankleR', 'ankleR'], ['ankleL', 'ankleL'], ['toeR', 'toeR'], ['toeL', 'toeL'], ['hipR', 'hipR'], ['hipL', 'hipL']] as const) {
    const b = out.v3(col)
    const d = J[key]
    joint[col] = med(b.map((p, f) => dist(p, [d[3 * f], d[3 * f + 1], d[3 * f + 2]]) * 1000))
  }
  const fr = out.col('footMinR')
  const fl = out.col('footMinL')
  const stance: number[] = []
  for (const c of F.contacts)
    for (let f = Math.ceil(c.on * run.fps); f <= Math.floor(c.off * run.fps) && f < fr.length; f++) stance.push((Math.min(fr[f], fl[f]) - job.job.floorZ) * 100)
  const m = out.meta
  return {
    id, speed: sp, a, meta: m,
    rawRigidMm: raw.map((p, f) => dist(p, psisRigid[f]) * 1000),
    blenderRigidUm: maxOf(bl.map((p, f) => dist(p, psisRigid[f]) * 1e6)),
    rotDeg, joint,
    floor: { stance, min: (Math.min(minOf(fr), minOf(fl)) - job.job.floorZ) * 100 },
    dropped: job.job.dropped,
    hipWidth: { rig: Number(m.hipHalfWidthRig) * 200, data: Number(m.hipHalfWidthData) * 200 },
    seconds: Number(m.seconds), cached,
  }
}

function listRuns(): [string, string][] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim().split('/') as [string, string])
  // phone.sim.ts と同じ人：3つの速さがそろい、3つの速さの床反力の中身がちがう人
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
  return ids.flatMap((id) => SPEEDS.map((sp) => [id, sp] as [string, string]))
}

it('Blender の体で、腰スマホの値が印からの値と同じになるか', () => {
  if (!RBDS) {
    console.log('RBDS_DIR がないので飛ばした')
    return
  }
  if (!existsSync(BIN)) {
    console.log(`Blender（${BIN}）がないので飛ばした`)
    return
  }
  const list = listRuns()
  const outs: RunOut[] = []
  const failed: string[] = []
  for (const [id, sp] of list) {
    try {
      outs.push(oneRun(id, sp))
    } catch (err) {
      failed.push(`${id} 秒速${Number(sp) / 10}m：${(err as Error).message.split('\n')[0]}`)
    }
  }
  expect(outs.length).toBeGreaterThan(0)
  const tol = tolerances()
  const m0 = outs[0].meta
  const PATHS = [
    ['rigid', '剛体（TypeScript）'],
    ['blender', 'Blender の骨に付けた点'],
    ['atSkin', '骨に付けた点を皮膚の頂点の場所へ'],
    ['skin', 'Blender の皮膚の頂点'],
    ['patch', 'Blender の皮膚の面（半径 3cm の平均）'],
  ] as const

  say('# Blender の体で、腰スマホの値が「印から」と同じになるか（仮想実験 sim/blender.sim.ts）')
  say()
  say(
    '3Dの人の体（MakeHuman の体を MPFB で作る。体・骨の素材は CC0）を Blender で研究データ（RBDS：Fukuchi 2017、トレッドミル）の走りどおりに動かし、' +
      'その体の腰に付けたスマホの点の動きを、sim/phone.sim.ts と同じ道（仮想のスマホの値 → アプリの estimate・hipSink）に通して、印から作った値（phone.sim.ts と同じもの）と比べた。' +
      'これから崩れた走りをこの体で作る前に、体を通しても値が変わらないことを確かめるためのもの。体の作り方は sim/blender-data.ts と sim/blender/body.py の先頭。',
  )
  say()
  say(`Blender ${m0.blender}・MPFB ${m0.mpfb}（骨 ${m0.rig}）。走り ${outs.length} 本（${[...new Set(outs.map((o) => o.id))].length} 人。${SPEEDS.filter((s) => outs.some((o) => o.speed === s)).map((s) => `秒速${Number(s) / 10}m`).join('・')}）。` +
    `Blender で動かした時間は1本 ${fx(med(outs.map((o) => o.seconds)), 1)} 秒（真ん中）。`)
  if (failed.length) say(`使えなかった走り：${failed.join('、')}`)
  say()

  // ---- まとめ ----
  // 差を、道の段ごとに分ける：① 体を通す道そのもの ② 骨盤を硬い塊とみなすこと ③ 付ける場所 ④ 皮膚の動き ⑤ 1点か面か。⑥ は全部を合わせた差
  const STEPS: [string, keyof RunOut['a'], keyof RunOut['a']][] = [
    ['① Blender の骨に付けた点 − 剛体（体を通す道の確かめ）', 'blender', 'rigid'],
    ['② 剛体 − 印（骨盤を硬い塊とみなすこと）', 'rigid', 'marker'],
    ['③ 骨に付けた点を皮膚の頂点の場所へ − Blender の骨に付けた点（付ける場所のちがい）', 'atSkin', 'blender'],
    ['④ 皮膚の頂点 − 骨に付けた点を皮膚の頂点の場所へ（骨盤以外の骨の重みのぶん）', 'skin', 'atSkin'],
    ['⑤ 皮膚の面 − 皮膚の頂点（1点か、面の平均か）', 'patch', 'skin'],
    ['⑥ 皮膚の面 − 印（合わせた差）', 'patch', 'marker'],
  ]
  say('## まとめ')
  say()
  say('同じ走り・同じ雑音の種で、道を1段ずつ変えたときの値の差（1本ごとに出し、全部の走りでまとめた）。各欄は「差の平均／差の大きさ（絶対値）の真ん中／いちばん大きい」。' +
    '目安＝result-phone.md の「付け直しのずれ」（同じ走りで、付け方を向き ±20°・位置 数 cm 変えたときの値のばらつき）。差の大きさの真ん中がこれ以下なら、その段のちがいは付け方のちがいより小さい（結果を変えない）とみなす。' +
    'ピッチは目安が 0.0% なので 0.1 歩/分（正解との誤差と同じ）、有効接地時間は接地の割合の目安を使った。人どうしのばらつき＝同じ速さの中の、印の値の人どうしの標準偏差（速さごとに出して平均）。')
  say()
  say(`| 測った値 | 印の値（平均） | 人どうしのばらつき | 目安 | ${STEPS.map(([n]) => n).join(' | ')} |`)
  say(`|---|---|---|---|${STEPS.map(() => '---').join('|')}|`)
  const verdict: Record<string, string[]> = {}
  for (const it of ITEMS) {
    // 腰の沈み込みは、値を出せない走りがある（phone.sim.ts の ② の説明）。出せた走りだけで平均する
    const base = outs.map((o) => o.a.marker.est[it.key]).filter(Number.isFinite)
    const t = tol[it.tolKey]
    const tolAbs = it.key === 'cadence' ? 0.1 : t ? ('pct' in t ? (t.pct / 100) * Math.abs(mean(base)) : t.abs) : NaN
    const spread = mean(SPEEDS.map((sp) => outs.filter((o) => o.speed === sp).map((o) => o.a.marker.est[it.key]).filter(Number.isFinite)).filter((v) => v.length >= 3).map(sd))
    const cells = STEPS.map(([n, a, b]) => {
      const d = outs.map((o) => o.a[a].est[it.key] - o.a[b].est[it.key]).filter(Number.isFinite)
      const ad = d.map(Math.abs)
      const okd = med(ad) <= tolAbs
      if (!okd) (verdict[n] ??= []).push(it.name)
      return `${sg(mean(d), it.d)}／${fx(med(ad), it.d)}／${fx(Math.max(...ad), it.d)}${okd ? '' : '（目安より大きい）'}`
    })
    const tolTxt = it.key === 'cadence' ? '0.1 歩/分' : t ? ('pct' in t ? `${t.pct}%（${fx(tolAbs, it.d)} ${it.unit}）` : `${t.abs} ${it.unit}`) : '-'
    say(`| ${it.name}（${it.unit || '割合'}） | ${fx(mean(base), it.d)} | ${fx(spread, it.d)} | ${tolTxt} | ${cells.join(' | ')} |`)
  }
  say()
  for (const [n] of STEPS) say(`- ${n}：${verdict[n] ? `目安より大きい項目は ${verdict[n].join('・')}` : '全部の項目が目安の中'}`)
  say()
  say('読み方の注意：')
  say('- ① が 0 なのは、Blender の骨盤の骨を、剛体の道と同じデータの値に置いているので、作り方から当然 0 になる。確かめたのは「Blender を通す道（骨の置き方・親子の受け継ぎ・書き出し・単位・向き）に誤差がない」ことで、' +
    'Blender の体の動きが本物の人に合っているかではない')
  say('- ④ は、本物の皮膚・軟部組織の動きではない。腰（spine_01）は骨盤といっしょに動かしている（body.py）ので、皮膚の頂点が骨盤と別に動くのは、' +
    'ほぼ太もも（と spine_02）の重みのぶんだけ。本物の皮膚の揺れは入っていない')
  say('- ③ の約 4〜5cm は、MakeHuman の体が研究データの人の形に合っていないことによる（体の腰の後ろの皮膚が、印より前にある。静止画の赤い箱が皮膚の外に浮いて見えるのはこのため）。' +
    'このあとの崩れた走りの実験では、スマホの点を体の皮膚の面に置き、ふつうの基準も Blender の体のふつうの走りにする（印の道とは比べない）')
  say()

  // ---- 正解とのかたより ----
  say('## 正解とのかたより（道ごと）')
  say()
  say('かたより＝測った値 − 正解（全部の走りの平均）。正解は phone.sim.ts と同じ（ピッチ・有効接地時間・接地の割合・ブレーキは床反力、上下動・沈み込みはその道の点の高さ）。' +
    '印の道の値は、phone.sim.ts の同じ走りの値と同じもの（同じコード・同じ雑音の種）。28人×3つの速さを全部流したときは、result-phone.md のまとめの「かたより」と同じになる。')
  say()
  say(`| 測った値 | 印 | ${PATHS.map(([, n]) => n).join(' | ')} |`)
  say(`|---|---|${PATHS.map(() => '---').join('|')}|`)
  for (const it of ITEMS) {
    const b = (k: keyof RunOut['a']) => {
      const d = outs.map((o) => o.a[k].est[it.key] - o.a[k].tru[it.key]).filter(Number.isFinite)
      return sg(mean(d), it.d)
    }
    say(`| ${it.name}（${it.unit || '割合'}） | ${b('marker')} | ${PATHS.map(([k]) => b(k)).join(' | ')} |`)
  }
  say()

  // ---- 道のちがいの元 ----
  say('## 差はどこから来るか')
  say()
  const rr = outs.flatMap((o) => o.rawRigidMm)
  say(`- 印と剛体：左右の PSIS の印の真ん中は、骨盤の印6つを硬い塊として重ねた動きから、コマごとに 真ん中 ${fx(med(rr), 1)}mm・95% ${fx(q(rr, 0.95), 1)}mm・いちばん大きい ${fx(maxOf(rr), 1)}mm ずれて動く（皮膚の上の印なので）。` +
    'Blender の骨盤の骨は硬い塊なので、Blender の道は剛体と比べるのが筋。印と剛体の差は、体を通すかどうかではなく「骨盤を硬い塊とみなすか」の差。どちらが本物の骨盤の点に近いかは、この実験では分からない（硬い塊の重ね方も、前の ASIS・横の腸骨稜の印の皮膚の揺れを受ける）')
  say(`- Blender の骨に付けた点と剛体の点の差：いちばん大きい ${fx(Math.max(...outs.map((o) => o.blenderRigidUm)), 1)}µm。骨盤の向きの差：いちばん大きい ${fx(Math.max(...outs.map((o) => o.rotDeg)), 4)}°。` +
    `Blender が計算した骨の姿勢と、置いた姿勢の差：いちばん大きい ${fx(Math.max(...outs.map((o) => Number(o.meta.poseErrM))) * 1e6, 1)}µm（Blender の中は 32 ビットの小数）`)
  const so = outs.map((o) => o.meta.skinOffsetM as number[])
  say(`- 皮膚の頂点は、腰の後ろの点（直立の PSIS の真ん中）から 真ん中 ${fx(med(outs.map((o) => Number(o.meta.skinToPointMm))), 0)}mm 離れている（立った形で、前 ${fx(med(so.map((v) => v[0] * 1000)), 0)}mm・左 ${fx(med(so.map((v) => v[1] * 1000)), 0)}mm・上 ${fx(med(so.map((v) => v[2] * 1000)), 0)}mm。` +
    '体の形を研究データの人に合わせていないので、MakeHuman の体の腰の後ろは、印より前にある）。皮膚の頂点に効いている骨（重み、1本目。pelvis と spine_01 はいっしょに動くので、骨盤と別に動くのは太もも・spine_02 のぶんだけ）：' +
    Object.entries(m0.skinWeights as Record<string, number>).filter(([k]) => !['body', 'Left', 'Right', 'Mid'].includes(k)).map(([k, v]) => `${k} ${v}`).join('・'))
  say()

  // ---- 体の当てはまり ----
  say('## 体の当てはまり（関節・床・股関節の幅）')
  say()
  say('体の大きさは、脚の長さ（股関節〜膝〜足首）が研究データの人と同じになるよう、全体を同じ割合で変えた。太もも・すねは、残りの長さのちがいを骨の向きに伸ばして合わせた。' +
    '関節の差は Blender の骨の根元・先とデータの関節の差（コマごとの真ん中、mm）。床は、トレッドミルの面の高さ（足裏の点の低いほう 2%）。体の足は裸足で、研究データの人は靴をはいている。')
  say()
  say('| 走り | 大きさ | 伸ばし 太もも 右/左・すね 右/左 | 膝 | 足首 | つま先の付け根 | 股関節（体 − データ） | 股関節の幅 体／データ（cm） | 接地中の足の底 − 床（cm、真ん中〔5%〜95%〕） | 足の底のいちばん低い − 床（cm） | 除いた印 |')
  say('|---|---|---|---|---|---|---|---|---|---|---|')
  for (const o of outs) {
    const st = o.meta.stretch as Record<string, number>
    say(`| ${o.id} 秒速${Number(o.speed) / 10}m | ${fx(Number(o.meta.scale), 3)} | ${fx(st.thigh_r, 2)}/${fx(st.thigh_l, 2)}・${fx(st.calf_r, 2)}/${fx(st.calf_l, 2)} | ` +
      `${fx((o.joint.kneeR + o.joint.kneeL) / 2, 1)} | ${fx((o.joint.ankleR + o.joint.ankleL) / 2, 1)} | ${fx((o.joint.toeR + o.joint.toeL) / 2, 0)} | ${fx((o.joint.hipR + o.joint.hipL) / 2, 0)} | ` +
      `${fx(o.hipWidth.rig, 1)}／${fx(o.hipWidth.data, 1)} | ${fx(med(o.floor.stance), 1)}〔${fx(q(o.floor.stance, 0.05), 1)}〜${fx(q(o.floor.stance, 0.95), 1)}〕 | ${fx(o.floor.min, 1)} | ${o.dropped.join('・') || '-'} |`)
  }
  say()
  say('- 膝・足首は根元をデータの関節に置くので、差はほぼ 0。つま先の付け根の差は、体の足の長さ（足首〜付け根）とデータの足の長さのちがい（足の骨は伸ばしていない）')
  say('- 股関節の差：MakeHuman の体の股関節（太ももの骨の根元）は、データの股関節の中心（Harrington 2007 の式）より外にある。体の形をつぶさないよう、体の股関節のまま膝へ向けた（body.py の先頭）')
  say('- 足の底が床より上にあるのは、研究データの人の靴の底のぶん（体は裸足）。床より下（負）はめり込み')
  say()

  // ---- 1本ごと ----
  say('## 1本ごとの値')
  say()
  say(`値は 印 ／ ${PATHS.map(([, n]) => n).join(' ／ ')} の順。`)
  say()
  say(`| 走り | ${ITEMS.map((it) => `${it.name}（${it.unit || '割合'}）`).join(' | ')} |`)
  say(`|---|${ITEMS.map(() => '---').join('|')}|`)
  for (const o of outs)
    say(`| ${o.id} 秒速${Number(o.speed) / 10}m | ${ITEMS.map((it) => [fx(o.a.marker.est[it.key], it.d), ...PATHS.map(([k]) => fx(o.a[k].est[it.key], it.d))].join(' ／ ')).join(' | ')} |`)
  say()
  // 静止画は、描いたかどうかに関係なく、フォルダにあれば結果に書く（描かずに流し直しても段落が消えないように）
  const drawn = existsSync(PNG) ? [...new Set(readdirSync(PNG).map((f) => f.match(/^(RBDS\d{3})T(\d\d)_(side|oblique)_f\d+\.png$/)).filter((m) => m && outs.some((o) => o.id === m[1] && o.speed === m[2])).map((m) => `${m![1]} 秒速${Number(m![2]) / 10}m`))] : []
  if (drawn.length) {
    say(`静止画（真横と斜め、${drawn.join('・')} の 10.0〜10.4 秒、0.1 秒ごと）は ${PNG.replace(homedir(), '~')} にある（リポジトリには置かない）。`)
    say()
  }

  // ---- 限界 ----
  say('## 限界（この実験で分からないこと）')
  say()
  say('- 体の形は研究データの人に合わせていない（男女と脚の長さだけ）。腰の後ろの皮膚の場所、股関節の幅、足の長さがちがう。崩れた走りを作るときに、体の形が値を動かすかは別に見る')
  say('- 研究データに上体・腕の印がないので、胸から上は骨盤の平均の向きのまま、腕は作った振り。腰のスマホの点には関係しないが、カメラで描くときは本物の走りとちがう')
  say('- 皮膚の動きは MakeHuman の重み（骨ごとの引っぱり方）しだいで、本物の皮膚・ベルトの動きではない。ベルトの中のスマホの揺れは sim/phone-wobble.sim.ts')
  say('- 体は裸足。靴をはかせていない')
  say()
  writeFileSync(OUT, lines.join('\n'))
  // Blender の骨に付けた点は、剛体の点と同じになるはず（体を通す道がこわれたら気づけるように）
  for (const o of outs) expect(o.blenderRigidUm).toBeLessThan(100)
}, 4 * 3600_000) // 84本で Blender を動かし直すと約30分（sim/vitest.config.ts の既定 10分では足りない）
