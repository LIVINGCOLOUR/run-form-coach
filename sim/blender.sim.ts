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
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { blenderOut, bodyJob, readBodyOut, runFromPoint, type BodyOpts } from './blender-data'
import { butter, deviceToBody, heightOf, loadForces, motionOf, smoothRun, stepTruths, virtualPhone, type Forces, type PelvisRun, type PhoneOpts, type Place, type StepTruth } from './phone-data'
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
// 皮膚の動きの確かめ（腰の骨を骨盤から離す体）を流す走り。既定は 3人（RBDS002・010・020）× 3つの速さ
const SKIN_RUNS = (process.env.BLENDER_SKIN_RUNS ?? ['RBDS002', 'RBDS010', 'RBDS020'].flatMap((id) => ['25', '35', '45'].map((sp) => `${id}/${sp}`)).join(',')).split(',').filter(Boolean)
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
const corr = (x: number[], y: number[]) => {
  const mx = mean(x)
  const my = mean(y)
  let a = 0
  let b = 0
  let c = 0
  for (let i = 0; i < x.length; i++) {
    a += (x[i] - mx) * (y[i] - my)
    b += (x[i] - mx) ** 2
    c += (y[i] - my) ** 2
  }
  return a / Math.sqrt(b * c)
}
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

// 体の作り方の組（比べるため）：
//   new：人ごとに合わせた体（MakeHuman の形の変え方で腰の幅・厚み・太ももとすねの割合を合わせ、股関節をデータの股関節の中心へ動かす）・靴をはかせる・腰の骨は骨盤といっしょ
//   old：前の作り方（MakeHuman のふつうの男女の体、合わせない、裸足）。前の結果との比べ
//   trunk・half：new の体で、腰（spine_01）の骨を骨盤から離す（胸と同じ平均の向き・その真ん中）。皮膚の動きの確かめ
type Variant = 'new' | 'old' | 'trunk' | 'half'
const VARIANT_OPTS: Record<Variant, BodyOpts> = {
  new: {},
  old: { fit: false, shoes: null },
  trunk: { spine01: 'trunk' },
  half: { spine01: 'half' },
}

interface RunOut {
  id: string
  speed: string
  variant: Variant
  a: Record<'marker' | 'rigid' | 'blender' | 'atSkin' | 'skin' | 'patch', Agg>
  meta: Record<string, unknown>
  rawRigidMm: number[] // 印の点と剛体の点の差（mm、コマごと）
  blenderRigidUm: number // Blender の点と剛体の点の差のいちばん大きいもの（µm）
  rotDeg: number // Blender の骨盤の向きと、印の骨盤の向きの差のいちばん大きいもの（度。平均の向きをそろえたあと）
  joint: Record<string, number> // 関節の差（Blender − データ、mm の真ん中）
  floor: { stance: number[]; min: number } // 接地中の、低いほうの足の体の底の高さ − 床（cm）
  shoe: { stance: number[]; min: number } | null // 同じく、靴の底（靴をはかせたとき）
  dropped: string[]
  hipWidth: { rig: number; data: number }
  seconds: number
  // 皮膚の動き（骨盤の座標で、1歩〔同じ足の着地から次の着地〕の中の振れ幅の真ん中、mm）：
  //   sta：研究データの PSIS の印の真ん中 − その点を骨盤の印の集まりの硬い動きで運んだ点（本物の皮膚の印の、骨盤に対する動き）
  //   skin：Blender の皮膚の面 − その点を骨盤の骨といっしょに運んだ点（体の皮膚の、骨盤に対する動き）
  sta: { ap: number; vert: number; lat: number }
  skinMot: { ap: number; vert: number; lat: number }
  distPM: number[] // 皮膚の面と、PSIS の印の真ん中の距離（mm、コマごと）
  reach: { frac: number; maxMm: number } // データの股関節の中心〜足首が、体の太もも＋すねより長いコマの割合と、いちばん長い差（mm）
  corr: { pos: number; acc: number; accRatio: number } // 皮膚の面と PSIS の印の真ん中の、上下の位置・上下の加速度（15Hz でならす）の、コマごとの相関と、加速度の大きさの比（皮膚の面 ÷ 印）
}

function blenderRun(id: string, sp: string, variant: Variant): { out: ReturnType<typeof readBodyOut>; job: ReturnType<typeof bodyJob> } {
  const body = bodyJob(RBDS!, id, sp, VARIANT_OPTS[variant])
  const render = variant === 'new' && RENDER.includes(`${id}/${sp}`)
  const blend = render ? join(DIR, 'blend', `${id}T${sp}.blend`) : null
  const tag = variant === 'new' ? `${id}T${sp}` : `${id}T${sp}_${variant}`
  const out = blenderOut({ bin: BIN, dir: join(DIR, 'runs'), work: DIR, job: body.job, tag, blend, script: SCRIPT })
  if (render) {
    const frames = [0, 15, 30, 45, 60].map((d) => 1501 + d).join(',')
    execFileSync(BIN, ['-b', blend!, '--python', 'sim/blender/render.py', '--', PNG, String(body.job.floorZ), frames], { encoding: 'utf8', maxBuffer: 64 << 20 })
  }
  return { out, job: body }
}

// 1歩（同じ足の着地から次の着地）ごとの振れ幅の真ん中（骨盤の座標の 前後・上下・左右、mm）
function strideRange(d: V3[], R: number[][][], F: Forces, fps: number): { ap: number; vert: number; lat: number } {
  const loc = d.map((v, f) => [0, 1, 2].map((k) => R[f][0][k] * v[0] + R[f][1][k] * v[1] + R[f][2][k] * v[2]))
  const r: number[][] = [[], [], []]
  for (let k = 0; k + 2 < F.contacts.length; k++) {
    const f0 = Math.ceil(F.contacts[k].on * fps)
    const f1 = Math.floor(F.contacts[k + 2].on * fps)
    if (f1 >= loc.length || f1 - f0 < 10) continue
    for (let c = 0; c < 3; c++) {
      let lo = Infinity
      let hi = -Infinity
      for (let f = f0; f <= f1; f++) {
        lo = Math.min(lo, loc[f][c])
        hi = Math.max(hi, loc[f][c])
      }
      r[c].push((hi - lo) * 1000)
    }
  }
  return { ap: med(r[0]), lat: med(r[1]), vert: med(r[2]) }
}

function oneRun(id: string, sp: string, variant: Variant): RunOut {
  const subj = Number(id.slice(4))
  const seed = subj * 10 + SPEEDS.indexOf(sp) + 1 // phone.sim.ts と同じ雑音の種
  const { out, job } = blenderRun(id, sp, variant)
  const { run, psisRigid } = job
  const F = loadForces(RBDS!, id, sp)
  const rot = out.mat('pelvis')
  // 骨盤の骨に付けた点を、皮膚の頂点の場所（立った形で）にずらしたもの。皮膚の点との差を「場所のちがい」と「皮膚の動き」に分けるため
  const off = (out.meta.skinOffsetM as number[]).map((v, k) => v + job.job.psisRest[k])
  const PR = job.job.pelvisRot
  const HM = job.job.hjcMid
  const carryRest = (o: number[]): V3[] => Array.from({ length: run.frames }, (_, f) =>
    [0, 1, 2].map((r) => HM[3 * f + r] + PR[9 * f + 3 * r] * o[0] + PR[9 * f + 3 * r + 1] * o[1] + PR[9 * f + 3 * r + 2] * o[2]) as V3)
  const atSkin = carryRest(off)
  const patch = out.v3('patch')
  const a = {
    marker: through(run, F, seed),
    rigid: through(runFromPoint(psisRigid, run.R, run.fps), F, seed),
    blender: through(runFromPoint(out.v3('rigid'), rot, run.fps), F, seed),
    skin: through(runFromPoint(out.v3('skin'), rot, run.fps), F, seed),
    patch: through(runFromPoint(patch, rot, run.fps), F, seed),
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
  const stanceOf = (r: Float64Array, l: Float64Array) => {
    const st: number[] = []
    for (const c of F.contacts)
      for (let f = Math.ceil(c.on * run.fps); f <= Math.floor(c.off * run.fps) && f < r.length; f++) st.push((Math.min(r[f], l[f]) - job.job.floorZ) * 100)
    return { stance: st, min: (Math.min(minOf(r), minOf(l)) - job.job.floorZ) * 100 }
  }
  const m = out.meta
  const hasShoe = (m.cols as string[]).includes('shoeMinR')
  // データの股関節の中心〜足首と、体の太もも＋すね（骨を伸ばさないときに届くか。③ の ik のかたちで足していた 1.01 倍が要るかの確かめ）
  const tl = m.thighRestM as Record<string, number> | undefined
  const cl = m.calfRestM as Record<string, number> | undefined
  let over = 0
  let n = 0
  let maxEx = -Infinity
  // 足首は、靴の高さ合わせで、すねの向きに ankleDrop だけ下げて置く（body.py）。そのぶんも入れて数える
  const drop = Number((m.fit as { ankleDrop?: number } | undefined)?.ankleDrop ?? 0)
  if (tl && cl)
    for (const [s, b] of [['R', 'r'], ['L', 'l']] as const) {
      const H = J[`hip${s}`]
      const A = J[`ankle${s}`]
      const K = J[`knee${s}`]
      const lim = tl[b] + cl[b]
      for (let f = 0; f < run.frames; f++) {
        const u = [A[3 * f] - K[3 * f], A[3 * f + 1] - K[3 * f + 1], A[3 * f + 2] - K[3 * f + 2]]
        const un = Math.hypot(u[0], u[1], u[2]) || 1
        const a2 = [0, 1, 2].map((k) => A[3 * f + k] + (drop * u[k]) / un)
        const d = Math.hypot(H[3 * f] - a2[0], H[3 * f + 1] - a2[1], H[3 * f + 2] - a2[2])
        n++
        if (d > lim) over++
        maxEx = Math.max(maxEx, (d - lim) * 1000)
      }
    }
  return {
    id, speed: sp, variant, a, meta: m,
    rawRigidMm: raw.map((p, f) => dist(p, psisRigid[f]) * 1000),
    blenderRigidUm: maxOf(bl.map((p, f) => dist(p, psisRigid[f]) * 1e6)),
    rotDeg, joint,
    floor: stanceOf(out.col('footMinR'), out.col('footMinL')),
    shoe: hasShoe ? stanceOf(out.col('shoeMinR'), out.col('shoeMinL')) : null,
    dropped: job.job.dropped,
    hipWidth: { rig: Number(m.hipHalfWidthRig) * 200, data: Number(m.hipHalfWidthData) * 200 },
    seconds: Number(m.seconds),
    sta: strideRange(raw.map((p, f) => [p[0] - psisRigid[f][0], p[1] - psisRigid[f][1], p[2] - psisRigid[f][2]] as V3), run.R, F, run.fps),
    skinMot: strideRange(patch.map((p, f) => [p[0] - atSkin[f][0], p[1] - atSkin[f][1], p[2] - atSkin[f][2]] as V3), run.R, F, run.fps),
    distPM: patch.map((p, f) => dist(p, raw[f]) * 1000),
    reach: { frac: n ? over / n : NaN, maxMm: maxEx },
    corr: (() => {
      const zp = butter(patch.map((p) => p[2]), run.fps, 15)
      const zm = butter(raw.map((p) => p[2]), run.fps, 15)
      const acc = (z: number[]) => z.slice(1, -1).map((v, i) => (z[i + 2] - 2 * v + z[i]) * run.fps * run.fps)
      const ap = acc(zp)
      const am = acc(zm)
      const rmsOf = (x: number[]) => Math.sqrt(mean(x.map((v) => v * v)))
      return { pos: corr(zp, zm), acc: corr(ap, am), accRatio: rmsOf(ap) / rmsOf(am) }
    })(),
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
  const outs: RunOut[] = [] // new（人ごとに合わせた体）
  const olds: RunOut[] = [] // old（前の作り方）
  const vars: RunOut[] = [] // 皮膚の動きの確かめ（腰の骨の動かし方を変える）
  const failed: string[] = []
  for (const [id, sp] of list) {
    try {
      outs.push(oneRun(id, sp, 'new'))
      olds.push(oneRun(id, sp, 'old'))
      if (SKIN_RUNS.includes(`${id}/${sp}`)) for (const v of ['trunk', 'half'] as Variant[]) vars.push(oneRun(id, sp, v))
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

  // ---- 体を人ごとに合わせる ----
  const at35 = outs.filter((o) => o.speed === '35')
  say('## 体を人ごとに合わせた（何を・どれだけ）')
  say()
  say('人ごとに、直立と走りの印から、股関節の中心（Harrington 2007）の幅・腰の後ろの皮膚の場所（PSIS の印の中心より 1cm 前＝印の半径と台のぶん、の仮の値）・股関節の中心〜膝〜足首の長さを出し、' +
    'MakeHuman の形の変え方（腰の幅・腰の前後の厚み・太ももとすねの割合。重みは MakeHuman の決まった範囲 −1〜1）をニュートン法で合わせた。' +
    '形の変え方で届かなかった残りは、股関節（太ももの骨の根元）を、腰の後ろの皮膚からデータどおりの場所へ動かして埋めた（body.py の relocate_hips）。全体の大きさは脚の長さで合わせる。')
  say()
  say('| 人（秒速3.5m の走り） | 形の重み 幅／厚み／脚の割合 | 股関節の幅の半分 cm：データ／前の体／形だけ | 腰の後ろの皮膚の深さ cm（股関節の中心から）：データ／前の体／形だけ | 股関節を動かした量 cm（前後／幅の半分） | 太もも・すねの伸ばし（右/左） | 走っている間の、皮膚の面と印の距離 mm（真ん中〔5〜95%〕） |')
  say('|---|---|---|---|---|---|---|')
  for (const o of at35) {
    const f = o.meta.fit as { weights: number[]; target: number[]; fitted: number[]; base: number[]; relocate: { dxM: number; halfWBefore: number }[] }
    if (!f || !f.weights) continue
    const leg = Number(o.meta.dataLegM) + Number((o.meta.fit as { calfExtraM?: number }).calfExtraM ?? 0)
    const st = o.meta.stretch as Record<string, number>
    const r0 = f.relocate[0]
    say(`| ${o.id} | ${f.weights.map((w) => fx(w, 2)).join('／')} | ${fx(f.target[0] * leg * 100, 1)}／${fx(f.base[0] * leg * 100, 1)}／${fx(f.fitted[0] * leg * 100, 1)} | ` +
      `${fx(f.target[1] * leg * 100, 1)}／${fx(f.base[1] * leg * 100, 1)}／${fx(f.fitted[1] * leg * 100, 1)} | ${fx(r0.dxM * 100, 1)}／${fx((Number(o.meta.hipHalfWidthData) - r0.halfWBefore) * 100, 1)} | ` +
      `${fx(st.thigh_r, 3)}/${fx(st.thigh_l, 3)}・${fx(st.calf_r, 3)}/${fx(st.calf_l, 3)} | ${fx(med(o.distPM), 1)}〔${fx(q(o.distPM, 0.05), 1)}〜${fx(q(o.distPM, 0.95), 1)}〕 |`)
  }
  say()
  {
    const ws = at35.map((o) => (o.meta.fit as { weights: number[] }).weights)
    const atBound = (k: number) => ws.filter((w) => Math.abs(Math.abs(w[k]) - 1) < 1e-6).length
    const dx = at35.map((o) => (o.meta.fit as { relocate: { dxM: number }[] }).relocate[0].dxM * 100)
    const dw = at35.map((o) => (Number(o.meta.hipHalfWidthData) - (o.meta.fit as { relocate: { halfWBefore: number }[] }).relocate[0].halfWBefore) * 100)
    const st = outs.flatMap((o) => Object.values(o.meta.stretch as Record<string, number>).filter((v) => v !== 1))
    say(`- 形の変え方の重みが決まった範囲の端（±1）に当たった人：腰の幅 ${atBound(0)}・腰の厚み ${atBound(1)}・脚の割合 ${atBound(2)} 人（${at35.length} 人のうち）。` +
      `端に当たった人は、形だけでは届かず、残りを股関節を動かして埋めた：前後 真ん中 ${fx(med(dx), 1)}cm（${fx(Math.min(...dx), 1)}〜${fx(Math.max(...dx), 1)}cm。正は前へ）、幅の半分 ${fx(med(dw), 1)}cm（${fx(Math.min(...dw), 1)}〜${fx(Math.max(...dw), 1)}cm）`)
    say(`- 太もも・すねの伸ばし（データの長さ ÷ 体の骨の長さ）：全部の走りで ${fx(Math.min(...st), 3)}〜${fx(Math.max(...st), 3)}（前の体は ${fx(Math.min(...olds.flatMap((o) => Object.values(o.meta.stretch as Record<string, number>).filter((v) => v !== 1))), 3)}〜${fx(Math.max(...olds.flatMap((o) => Object.values(o.meta.stretch as Record<string, number>).filter((v) => v !== 1))), 3)}）`)
    say('- 腰の後ろの皮膚と印の距離は、**立った形では作り方から決まる**（皮膚が印の中心より 1cm 前にくるよう股関節を動かしたので、そこでの差は 0）。作り方から決まらないのは、走っている間の距離（上の表の右の列）と、下の「皮膚の動き」')
  }
  say()

  // ---- 皮膚の動き ----
  say('## 皮膚の動き（研究データの皮膚の印と比べる）')
  say()
  say('研究データの PSIS の印は皮膚に貼ってあり、骨盤に対して本物の皮膚の動きをする。印の真ん中が、骨盤の印6つの硬い動きで運んだ同じ点から、1歩（同じ足の着地から次の着地）の中でどれだけ動くか（骨盤の座標）を、' +
    'Blender の皮膚の面が、骨盤の骨といっしょに運んだ同じ点からどれだけ動くかと比べた。Blender の腰（spine_01）の骨の動かし方を3つ試した：骨盤といっしょ（new）・胸と同じ骨盤の平均の向き（trunk）・その真ん中（half）。' +
    `走りは ${[...new Set(vars.map((o) => `${o.id} 秒速${Number(o.speed) / 10}m`))].join('・')}。`)
  say()
  say('| もの | 走り | 前後 mm（1歩の振れ幅の真ん中） | 上下 mm | 左右 mm |')
  say('|---|---|---|---|---|')
  const sub = (v: Variant) => (v === 'new' ? outs.filter((o) => SKIN_RUNS.includes(`${o.id}/${o.speed}`)) : vars.filter((o) => o.variant === v))
  const staRows = sub('new')
  const row3 = (label: string, xs: { ap: number; vert: number; lat: number }[]) => say(`| ${label} | ${xs.length} | ${fx(med(xs.map((x) => x.ap)), 1)}（${fx(Math.min(...xs.map((x) => x.ap)), 1)}〜${fx(Math.max(...xs.map((x) => x.ap)), 1)}） | ${fx(med(xs.map((x) => x.vert)), 1)}（${fx(Math.min(...xs.map((x) => x.vert)), 1)}〜${fx(Math.max(...xs.map((x) => x.vert)), 1)}） | ${fx(med(xs.map((x) => x.lat)), 1)}（${fx(Math.min(...xs.map((x) => x.lat)), 1)}〜${fx(Math.max(...xs.map((x) => x.lat)), 1)}） |`)
  row3('研究データの PSIS の印（本物の皮膚）', staRows.map((o) => o.sta))
  row3('全部の走り（84本）の PSIS の印', outs.map((o) => o.sta))
  for (const [v, nm] of [['new', 'Blender の皮膚の面：腰の骨は骨盤といっしょ（new）'], ['half', 'Blender の皮膚の面：腰の骨は真ん中（half）'], ['trunk', 'Blender の皮膚の面：腰の骨は胸と同じ（trunk）']] as [Variant, string][])
    row3(nm, sub(v).map((o) => o.skinMot))
  say()
  say('腰スマホの値への効き（同じ走り・同じ雑音の種で、皮膚の面に付けたスマホの値 − PSIS の印から作ったスマホの値。差の平均／差の大きさの真ん中）：')
  say()
  say(`| 腰の骨の動かし方 | ${ITEMS.map((it) => `${it.name}（${it.unit || '割合'}）`).join(' | ')} | 上下の位置の相関 | 上下の加速度の相関 | 加速度の大きさの比（皮膚の面 ÷ 印） |`)
  say(`|---|${ITEMS.map(() => '---').join('|')}|---|---|---|`)
  for (const [v, nm] of [['new', '骨盤といっしょ（new）'], ['half', '真ん中（half）'], ['trunk', '胸と同じ（trunk）']] as [Variant, string][]) {
    const xs = sub(v)
    const cells = ITEMS.map((it) => {
      const d = xs.map((o) => o.a.patch.est[it.key] - o.a.marker.est[it.key]).filter(Number.isFinite)
      return `${sg(mean(d), it.d)}／${fx(med(d.map(Math.abs)), it.d)}`
    })
    say(`| ${nm} | ${cells.join(' | ')} | ${fx(med(xs.map((o) => o.corr.pos)), 3)} | ${fx(med(xs.map((o) => o.corr.acc)), 3)} | ${fx(med(xs.map((o) => o.corr.accRatio)), 3)} |`)
  }
  say()
  {
    const d = (v: Variant, k: 'ap' | 'vert') => Math.abs(med(sub(v).map((o) => o.skinMot[k])) - med(staRows.map((o) => o.sta[k])))
    const bestV = (['new', 'half', 'trunk'] as Variant[]).reduce((a, b) => (d(b, 'ap') + d(b, 'vert') < d(a, 'ap') + d(a, 'vert') ? b : a))
    say(`- 本物の皮膚の印の動き（前後・上下の振れ幅の真ん中）にいちばん近かったのは「${bestV === 'new' ? '骨盤といっしょ' : bestV === 'half' ? '真ん中' : '胸と同じ'}」。` +
      '腰の骨を骨盤から離すと、皮膚は骨盤に対して動くようになるが、動き方（向き・時刻）は骨の重みしだいで、印の動きの形まで合わせられたかは、上の相関で見る')
    say('- 研究データの印の動きには、本物の皮膚の揺れのほかに、骨盤の印6つの硬い重ね合わせの誤差（前の ASIS・横の腸骨稜の印の揺れ）も入る。どこまでが PSIS の皮膚の動きかは、この実験では分けられない')
  }
  say()

  // ---- 前の結果からの変わり ----
  say('## 前の結果（体を合わせる前）からどう変わったか')
  say()
  say('同じ 84 本で、前の作り方（MakeHuman のふつうの体・裸足）と、人ごとに合わせた体（靴あり）を両方流して並べた。')
  say()
  say('| もの | 前（合わせる前） | 今（人ごとに合わせた） |')
  say('|---|---|---|')
  const both = (label: string, f: (o: RunOut) => number, d: number, unit: string) =>
    say(`| ${label} | ${fx(med(olds.map(f)), d)}${unit}（${fx(Math.min(...olds.map(f)), d)}〜${fx(Math.max(...olds.map(f)), d)}） | ${fx(med(outs.map(f)), d)}${unit}（${fx(Math.min(...outs.map(f)), d)}〜${fx(Math.max(...outs.map(f)), d)}） |`)
  both('立った形の、皮膚のいちばん近い頂点と印の距離', (o) => Number(o.meta.skinToPointMm), 0, 'mm')
  both('走っている間の、皮膚の面と印の距離（1本の真ん中）', (o) => med(o.distPM), 0, 'mm')
  both('股関節の幅（体 − データ）', (o) => o.hipWidth.rig - o.hipWidth.data, 1, 'cm')
  both('接地中の、体の足の底 − 床（1本の真ん中）', (o) => med(o.floor.stance), 1, 'cm')
  say(`| 接地中の、靴の底 − 床（1本の真ん中） | 靴なし | ${fx(med(outs.filter((o) => o.shoe).map((o) => med(o.shoe!.stance))), 1)}cm（${fx(Math.min(...outs.filter((o) => o.shoe).map((o) => med(o.shoe!.stance))), 1)}〜${fx(Math.max(...outs.filter((o) => o.shoe).map((o) => med(o.shoe!.stance))), 1)}） |`)
  say(`| 靴の底のいちばん低いところ − 床（めり込み） | 靴なし | ${fx(Math.min(...outs.filter((o) => o.shoe).map((o) => o.shoe!.min)), 1)}cm（いちばん低い走り） |`)
  both('骨を伸ばさないとき、足首に届かないコマ', (o) => o.reach.frac * 100, 2, '%')
  both('骨を伸ばさないとき、届かない長さのいちばん大きい', (o) => o.reach.maxMm, 0, 'mm')
  for (const it of ITEMS) {
    const f = (o: RunOut) => Math.abs(o.a.patch.est[it.key] - o.a.marker.est[it.key])
    say(`| 皮膚の面に付けたスマホ − 印から作ったスマホ：${it.name}（${it.unit || '割合'}、差の大きさ） | ${fx(med(olds.map(f).filter(Number.isFinite)), it.d)} | ${fx(med(outs.map(f).filter(Number.isFinite)), it.d)} |`)
  }
  both('上下の加速度の相関（皮膚の面と印）', (o) => o.corr.acc, 3, '')
  both('上下の加速度の大きさの比（皮膚の面 ÷ 印）', (o) => o.corr.accRatio, 3, '')
  say()
  say('- 骨を伸ばさないとき足首に届かないコマ：③ の崩れた走り（ik のかたち）で、脚を 1.01 倍に足していたのは、これを埋めるため。人ごとに合わせても残るなら、印の皮膚の揺れで股関節の中心〜足首の長さがコマごとに動くぶん（体を合わせても消えない）')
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
  say(`- ③ は、体の皮膚の面と、PSIS の印の中心の場所のちがい。人ごとに体を合わせたので、立った形で皮膚は印の中心の約 1cm 前（作り方から決まる）、頂点は ${fx(med(outs.map((o) => Number(o.meta.skinToPointMm))), 0)}mm（真ん中）。` +
    '前の体（合わせる前）では約 4〜5cm だった（上の「前の結果から」）。このあとの崩れた走りの実験では、スマホの点を体の皮膚の面に置き、ふつうの基準も Blender の体のふつうの走りにする')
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
    '人ごとに体を合わせ、皮膚を印の中心の 1cm 前に置いた。頂点は面の上のとびとびの点なので、いちばん近い頂点は少し上下にずれる）。皮膚の頂点に効いている骨（重み、1本目。pelvis と spine_01 はいっしょに動くので、骨盤と別に動くのは太もも・spine_02 のぶんだけ）：' +
    Object.entries(m0.skinWeights as Record<string, number>).filter(([k]) => !['body', 'Left', 'Right', 'Mid'].includes(k)).map(([k, v]) => `${k} ${v}`).join('・'))
  say()

  // ---- 体の当てはまり ----
  say('## 体の当てはまり（関節・床・股関節の幅）')
  say()
  say('体の大きさは、脚の長さ（股関節〜膝〜足首）が研究データの人と同じになるよう、全体を同じ割合で変えた。太もも・すねは、残りの長さのちがいを骨の向きに伸ばして合わせた。' +
    '関節の差は Blender の骨の根元・先とデータの関節の差（コマごとの真ん中、mm）。床は、トレッドミルの面の高さ（足裏の点の低いほう 2%）。体には MakeHuman の靴（shoes06、CC0）をはかせた。足の底は体（素足）の底、靴の底は靴のいちばん低い頂点。')
  say()
  say('| 走り | 大きさ | 伸ばし 太もも 右/左・すね 右/左 | 膝 | 足首 | つま先の付け根 | 股関節（体 − データ） | 股関節の幅 体／データ（cm） | 接地中の足の底 − 床（cm、真ん中〔5%〜95%〕） | 接地中の靴の底 − 床（cm、真ん中〔5%〜95%〕） | 靴の底のいちばん低い − 床（cm） | 除いた印 |')
  say('|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const o of outs) {
    const st = o.meta.stretch as Record<string, number>
    say(`| ${o.id} 秒速${Number(o.speed) / 10}m | ${fx(Number(o.meta.scale), 3)} | ${fx(st.thigh_r, 2)}/${fx(st.thigh_l, 2)}・${fx(st.calf_r, 2)}/${fx(st.calf_l, 2)} | ` +
      `${fx((o.joint.kneeR + o.joint.kneeL) / 2, 1)} | ${fx((o.joint.ankleR + o.joint.ankleL) / 2, 1)} | ${fx((o.joint.toeR + o.joint.toeL) / 2, 0)} | ${fx((o.joint.hipR + o.joint.hipL) / 2, 0)} | ` +
      `${fx(o.hipWidth.rig, 1)}／${fx(o.hipWidth.data, 1)} | ${fx(med(o.floor.stance), 1)}〔${fx(q(o.floor.stance, 0.05), 1)}〜${fx(q(o.floor.stance, 0.95), 1)}〕 | ` +
      `${o.shoe ? `${fx(med(o.shoe.stance), 1)}〔${fx(q(o.shoe.stance, 0.05), 1)}〜${fx(q(o.shoe.stance, 0.95), 1)}〕 | ${fx(o.shoe.min, 1)}` : '- | -'} | ${o.dropped.join('・') || '-'} |`)
  }
  say()
  say(`- 膝は根元をデータの関節に置くので、差はほぼ 0。足首は、靴の高さ合わせ（直立の足首の中心の高さ − 体の足首から靴の底までの高さ）で、すねの向きに 真ん中 ${fx(med(outs.map((o) => Number((o.meta.fit as { ankleDrop?: number }).ankleDrop ?? 0) * 1000)), 0)}mm 下げて置いた（その差が足首の列に出る）。` +
    'つま先の付け根の差は、体の足の長さ（足首〜付け根）とデータの足の長さのちがい（足の骨は伸ばしていない）')
  say('- 股関節の差：人ごとに合わせた体では、股関節（太ももの骨の根元）をデータの股関節の中心（Harrington 2007 の式）へ動かしたので、差は小さい。前の体では、MakeHuman の股関節が片側約 3cm 外にあった')
  say('- 床より下（負）はめり込み。足はデータの足（靴をはいた人の足首と足の印）に合わせて動かし、体には MakeHuman の靴をはかせた。靴の底の厚みは、データの人の靴と同じとは限らない')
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
  say('- 体は、腰の幅・腰の厚み・太ももとすねの割合と股関節の場所だけ人に合わせた。腰より上・足の長さ・体の太さは合わせていない。皮膚を印の中心の 1cm 前に置く「1cm」は、印の半径と台の厚みの仮の値（RBDS の印の大きさは確かめていない）')
  say('- 形の変え方（MakeHuman の重み −1〜1）で届かなかったぶんは、股関節の骨を動かして埋めた。動かした股関節のまわりの皮膚は、MakeHuman の重みのまま曲がる（見た目のゆがみは確かめていない）')
  say('- 研究データに上体・腕の印がないので、胸から上は骨盤の平均の向きのまま、腕は作った振り。腰のスマホの点には関係しないが、カメラで描くときは本物の走りとちがう')
  say('- 皮膚の動きは MakeHuman の重み（骨ごとの引っぱり方）しだいで、本物の皮膚・ベルトの動きではない。ベルトの中のスマホの揺れは sim/phone-wobble.sim.ts')
  say('- 靴は MakeHuman の素材（shoes06）で、研究データの人の靴の形・底の厚みとは合わせていない')
  say()
  writeFileSync(OUT, lines.join('\n'))
  // Blender の骨に付けた点は、剛体の点と同じになるはず（体を通す道がこわれたら気づけるように）
  for (const o of outs) expect(o.blenderRigidUm).toBeLessThan(100)
  // 体の合わせ方がこわれたら気づけるように：股関節を動かした量は 5cm まで、太もも・すねの伸ばしは 0.95〜1.05
  // （腰の後ろの皮膚の探し方が細すぎて、お尻の割れ目に当たり、股関節を 29cm 動かした人がいた〔RBDS003〕）
  for (const o of outs) {
    const f = o.meta.fit as { relocate?: { dxM: number }[] } | undefined
    if (f?.relocate) expect(Math.abs(f.relocate[0].dxM)).toBeLessThan(0.05)
    for (const v of Object.values(o.meta.stretch as Record<string, number>)) expect(Math.abs(v - 1)).toBeLessThan(0.05)
  }
}, 4 * 3600_000) // 84本で Blender を動かし直すと約30分（sim/vitest.config.ts の既定 10分では足りない）
