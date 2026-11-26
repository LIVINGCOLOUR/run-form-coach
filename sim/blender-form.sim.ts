// 仮想実験（崩れた走りを Blender の体で作る。③）：研究データ（RBDS）のふつうの走りから、同じ人・同じ速さのまま、
//   接地・力の山・ピッチを論文などの比で変えた走り（Khassetarash & Edwards 2026 の Groucho 型2段・Bonnaerens 2022 の「空中なしで」の指示・Van Hooren 2024 のピッチを下げた走り）と、
//   着地を脚の長さの 15% 前に出した走り（参考・根拠なし。④ には持ち込まない）を作り（sim/blender-form.ts）、人ごとに合わせた Blender の体（靴あり）を動かす（sim/blender/body.py の ik のかたち）。
//   作った走りは本物の崩れた走りではない。腰スマホに届く違いは、作った床反力を2回積分した重心の変わりと、骨盤と重心の相対の動きの扱い（仮定）で決まる
// 確かめること：
//   ・目標に入れた値（接地・力の山・ピッチ）と、作り方から決まる値（空中・接地の割合・重心の上下の振れ幅・接地中の重心の下がり・膝の曲がり・腰を下げた量）を分けて出す
//   ・アプリの値：相対の動きの扱い3通り（G・W・重心だけ）× 腰スマホの場所2つ（印の点・皮膚の点）の幅を出し、全部で向きがそろうものだけ向きとして書く（大きさは言わない）
//   ・本人の本物の記録（2026-11-09・10-19 の腰の iPhone・ファーウェイ。labValues.ts の区間ごとの値、時計はジャンプで合わせる）と、作った走りの値を並べる
//   ・作り方を本物で試す：Van Hooren のピッチを変えた走り（同じ人・同じ速さ）で、ふつうから同じ作り方で別の条件を当て、本物の骨盤の印から作った腰スマホの値と比べる。
//     予想「何も変わらない」「時間を伸ばすだけ」とも比べ、ほかの人の比を入れた形（本番と同じ）も出す。前後の力の式（決まり6）の数 BRAKE_GAIN も確かめる
//   ・数が壊れていないか：1周の上下の加速度の平均が 0、骨盤の飛び、接地中の足の滑り、骨の長さ、足首が届かないコマ（脚の余り 1.01 倍と 1.0 倍）、膝の逆曲がり、靴の底と床
//   ・ふつうの走りの膝（体とデータの関節）、接地を左右の足に分けた方法と、足の動きから見た接地とのずれ
//   腰スマホで雑音の中から拾えるか（感度）は次の段（④）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-form.sim.ts（結果は sim/result-blender-form.md。メモリが足りなければ NODE_OPTIONS=--max-old-space-size=12288 を付ける）
//   BLENDER_BIN・BLENDER_DIR は sim/blender.sim.ts と同じ。書き出しは BLENDER_DIR/forms/ にためる（同じ入力なら動かし直さない。1本 約15秒）
//   FORM_RUNS：走りの組（例 RBDS002/35,RBDS010/25。all で 28人×3つの速さ。既定 all）
//   FORM_RENDER：ふつうと崩れを並べた静止画を描く走り（例 RBDS002/35,RBDS010/25,RBDS020/45）。置き場所は FORM_PNG（既定 BLENDER_DIR/png-form）
//   FORM_MARGIN_RUNS：脚の余りを 1.0 倍にして足首が届くかを比べる走り（既定 RBDS002・010・020 × 3つの速さ）
//   VH_DIR・VH_CAD_DIR：Van Hooren の5つの速さとピッチを変えた走り（既定 ~/Developer/research-data/vanhooren・vanhooren-cadence。ないと「作り方を本物で試す」を飛ばす）
//   RFC_RUNS_DIR：本人の記録（既定 ~/Developer/research-data/runs。drill-20261109-2046・rfc-phone-20261109-2046…・drill-20261019-1514・rfc-phone-20261019-1525…）
import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { blenderOut, bodyJob, readBodyOut, runFromPoint, type BodyJob, type Side } from './blender-data'
import { BRAKE_GAIN, FORMS, VH_LOW, makeForm, retime, type FormOut, type FormSpec } from './blender-form'
import { butter, comPhone, deviceToBody, forcesFrom, loadForces, nearestRotation, smoothRun, virtualPhone, type Forces, type Mat, type PelvisMarker, type PelvisRun, type PhoneOpts, type Place } from './phone-data'
import type { V3 } from './rbds'
import { loadVh, type VhRun } from './vh-run'
import { RUNNING } from '../src/core/params'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, type PhoneMeasure } from '../src/modes/phone/signal'
import { BASE_SKIP, LAB_SETTLE, labRows, labSeconds, type LabSection } from '../src/modes/phone/labValues'
import type { PhoneLog } from '../src/modes/phone/log'
import { findJump } from '../scripts/treadmill/replay'
import { hipSink } from '../src/modes/phone/sink'
import { G } from '../src/modes/phone/simulate'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { waistGait } from '../src/modes/sensor/waistSit'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const PNG = process.env.FORM_PNG ?? join(DIR, 'png-form')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-form.md'
const RUNS = process.env.FORM_RUNS ?? 'all'
const RENDER = (process.env.FORM_RENDER ?? '').split(',').filter(Boolean)
const SCRIPT = 'sim/blender/body.py'
const SPEEDS = ['25', '35', '45']
const VH = process.env.VH_DIR ?? join(homedir(), 'Developer/research-data/vanhooren')
const VH_CAD = process.env.VH_CAD_DIR ?? join(homedir(), 'Developer/research-data/vanhooren-cadence')
const RUNS_DIR = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
// 仮想のスマホ（sim/phone.sim.ts と同じ決めごと。理由はそちら）
const CUT = 15
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
const BASE = deviceToBody([90, 0, -90])
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } }

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
const med = (a: number[]) => q(a, 0.5)
const maxOf = (a: ArrayLike<number>) => {
  let m = -Infinity
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]
  return m
}
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

type Job2 = BodyJob & { ik?: boolean; bend?: Record<Side, number[]> }

// Blender を動かす（同じ入力なら書き出しを使い回す。blender-data.ts の blenderOut）
const runBlender = (job: Job2, tag: string, blend: string | null) => blenderOut({ bin: BIN, dir: join(DIR, 'forms'), work: DIR, job, tag, blend, script: SCRIPT })

interface Check {
  id: string
  speed: string
  key: string
  form: FormOut
  meanAzMs2: number // 作り変えた範囲の、骨盤（皮膚の面）の上下の加速度の平均（m/s²）
  peakG: number // 1歩ごとの上下の加速度の山（重力を含む、g。皮膚の面、15Hz でならした値。真ん中）
  boneMm: number // 太もも・すねの長さの、毎コマのずれのいちばん大きいもの（mm）
  ankleErrMm: number // 足首が IK で届かなかったずれ（mm、いちばん大きい）
  clipped: number // 届かなかったコマ（左右の合計）
  hyper: number // 膝の逆曲がりのコマ（−1° より伸びた、左右の合計）
  kneeMinDeg: number // 膝の曲がりのいちばん小さいもの（度）
  kneeStanceDeg: number // 接地の真ん中の膝の曲がり（度、真ん中）
  kneeDataDeg: number // 同じく、データの関節（股関節の中心・膝・足首）から（ふつうのときだけ意味がある）
  kneeTdDeg: number // 着地の膝の曲がり（度、体）
  kneeDataTdDeg: number // 着地の膝の曲がり（度、データの関節から。ふつうのときだけ意味がある）
  apps: Partial<Record<VKey | 'bl', App>> // 仮想のスマホをアプリに通した値（作り変えた範囲）。bl：Blender の体の腰の後ろの皮膚の面（G）。ほかは appsOf
  footTc: number // 体の足の接地（足裏の点がいちばん低いところから 1.5cm 以内）の長さ（s、作り変えた歩の真ん中）
  legRatio: number // 体の脚の長さ ÷ 平均の骨の長さに合わせたときの長さ（ふつうのときだけ意味がある）
  sinkCm: number // 着地から接地中のいちばん低いところまでの、皮膚の面の下がり（cm、真ん中）
  footGapCm: number // 接地中の体の足の底 − 床（cm、真ん中）
  shoeGapCm: number // 接地中の靴の底 − 床（cm、真ん中）
  shoeMinCm: number // 作り変えた範囲の、靴の底のいちばん低い − 床（cm。負はめり込み）
  jumpG: number // 骨盤の骨の上下の加速度（ならさない、コマの2回差）のいちばん大きい（g、作り変えた範囲）。骨盤の飛びの見張り
}

function checkOf(id: string, sp: string, form: FormOut, out: ReturnType<typeof readBodyOut>): Check {
  const fps = form.job.fps
  const N = form.job.frames
  const patch = out.v3('patch')
  const z = butter(patch.map((p) => p[2]), fps, 15)
  const az = z.map((_, i) => (i < 1 || i > N - 2 ? NaN : (z[i + 1] - 2 * z[i] + z[i - 1]) * fps * fps))
  const [s0, s1] = form.checks.span
  const inSpan = az.filter((_, i) => i / fps >= s0 && i / fps <= s1 && Number.isFinite(az[i]))
  const steps = form.steps.filter((s) => s.on2 >= s0 && s.off2 <= s1)
  const peaks = steps.map((s) => {
    let m = -Infinity
    for (let f = Math.ceil(s.on2 * fps); f <= Math.floor(s.off2 * fps); f++) m = Math.max(m, az[f])
    return m / G + 1
  })
  const sinks = steps.map((s) => {
    const f0 = Math.round(s.on2 * fps)
    let lo = z[f0]
    for (let f = f0; f <= Math.floor(s.off2 * fps); f++) lo = Math.min(lo, z[f])
    return (z[f0] - lo) * 100
  })
  const info = out.meta.ikInfo as Record<Side, { L1: number; L2: number; clipped: number; ankleErrMaxM: number }>
  let boneMm = 0
  let hyper = 0
  let kneeMin = Infinity
  const stanceKnee: number[] = []
  const tdKnee: number[] = []
  const left = (f: number): number[] => {
    const R = form.job.pelvisRot
    return [R[9 * f + 1], R[9 * f + 4], R[9 * f + 7]] // 骨盤の左（回転の2つめの列）
  }
  for (const s of ['R', 'L'] as Side[]) {
    const H = out.v3(`hip${s}`)
    const K = out.v3(`knee${s}`)
    const A = out.v3(`ankle${s}`)
    for (let f = 0; f < N; f++) {
      const v1 = [K[f][0] - H[f][0], K[f][1] - H[f][1], K[f][2] - H[f][2]]
      const v2 = [A[f][0] - K[f][0], A[f][1] - K[f][1], A[f][2] - K[f][2]]
      const l1 = Math.hypot(v1[0], v1[1], v1[2])
      const l2 = Math.hypot(v2[0], v2[1], v2[2])
      boneMm = Math.max(boneMm, Math.abs(l1 - info[s].L1) * 1000, Math.abs(l2 - info[s].L2) * 1000)
      const c = [v1[1] * v2[2] - v1[2] * v2[1], v1[2] * v2[0] - v1[0] * v2[2], v1[0] * v2[1] - v1[1] * v2[0]]
      const lf = left(f)
      const sin = (c[0] * lf[0] + c[1] * lf[1] + c[2] * lf[2]) / (l1 * l2)
      const cos = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (l1 * l2)
      const deg = (Math.atan2(sin, cos) * 180) / Math.PI
      if (deg < -1) hyper++
      kneeMin = Math.min(kneeMin, deg)
    }
    for (const st of steps) if (st.side === s) {
      const ft = Math.round(st.on2 * fps)
      const u1 = [K[ft][0] - H[ft][0], K[ft][2] - H[ft][2]]
      const u2 = [A[ft][0] - K[ft][0], A[ft][2] - K[ft][2]]
      tdKnee.push((Math.acos((u1[0] * u2[0] + u1[1] * u2[1]) / (Math.hypot(u1[0], u1[1]) * Math.hypot(u2[0], u2[1]))) * 180) / Math.PI)
      const f = Math.round(((st.on2 + st.off2) / 2) * fps)
      const v1 = [K[f][0] - H[f][0], K[f][2] - H[f][2]]
      const v2 = [A[f][0] - K[f][0], A[f][2] - K[f][2]]
      stanceKnee.push((Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]))) * 180) / Math.PI)
    }
  }
  const kd: number[] = []
  const kdTd: number[] = []
  for (const st of steps) {
    const J = form.job.joints
    {
      const f = Math.round(st.on2 * fps)
      const g = (k: string) => [J[k as 'hipR'][3 * f], J[k as 'hipR'][3 * f + 2]]
      const H = g(`hip${st.side}`)
      const Kn = g(`knee${st.side}`)
      const A = g(`ankle${st.side}`)
      const v1 = [Kn[0] - H[0], Kn[1] - H[1]]
      const v2 = [A[0] - Kn[0], A[1] - Kn[1]]
      kdTd.push((Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]))) * 180) / Math.PI)
    }
    const f = Math.round(((st.on2 + st.off2) / 2) * fps)
    const g = (k: string) => [J[k as 'hipR'][3 * f], J[k as 'hipR'][3 * f + 2]]
    const H = g(`hip${st.side}`)
    const Kn = g(`knee${st.side}`)
    const A = g(`ankle${st.side}`)
    const v1 = [Kn[0] - H[0], Kn[1] - H[1]]
    const v2 = [A[0] - Kn[0], A[1] - Kn[1]]
    kd.push((Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]))) * 180) / Math.PI)
  }
  const fr = out.col('footMinR')
  const fl = out.col('footMinL')
  const gaps: number[] = []
  for (const st of steps) for (let f = Math.ceil(st.on2 * fps); f <= Math.floor(st.off2 * fps); f++) gaps.push((Math.min(fr[f], fl[f]) - form.job.floorZ) * 100)
  const hasShoe = (out.meta.cols as string[]).includes('shoeMinR')
  const sr = hasShoe ? out.col('shoeMinR') : fr
  const sl = hasShoe ? out.col('shoeMinL') : fl
  const sg: number[] = []
  for (const st of steps) for (let f = Math.ceil(st.on2 * fps); f <= Math.floor(st.off2 * fps); f++) sg.push((Math.min(sr[f], sl[f]) - form.job.floorZ) * 100)
  let smin = Infinity
  for (let f = Math.ceil(s0 * fps); f <= Math.floor(s1 * fps) && f < N; f++) smin = Math.min(smin, (Math.min(sr[f], sl[f]) - form.job.floorZ) * 100)
  const pz = out.col('pelvis.t.z')
  let jump = 0
  for (let f = Math.max(1, Math.ceil(s0 * fps)); f < Math.min(N - 1, Math.floor(s1 * fps)); f++) jump = Math.max(jump, Math.abs((pz[f + 1] - 2 * pz[f] + pz[f - 1]) * fps * fps) / G)
  return {
    id, speed: sp, key: form.spec.key, form,
    meanAzMs2: mean(inSpan), peakG: med(peaks), boneMm,
    ankleErrMm: Math.max(info.R.ankleErrMaxM, info.L.ankleErrMaxM) * 1000, clipped: info.R.clipped + info.L.clipped,
    hyper, kneeMinDeg: kneeMin, kneeStanceDeg: med(stanceKnee), kneeDataDeg: med(kd), kneeTdDeg: med(tdKnee), kneeDataTdDeg: med(kdTd),
    apps: (() => {
      const seed = Number(id.slice(4)) * 10 + SPEEDS.indexOf(sp) + 1
      return { bl: appVals(phoneOf(runFromPoint(out.v3('patch'), out.mat('pelvis'), fps), s0, s1, seed), s0, s1) }
    })(),
    footTc: (() => {
      const J = form.job.joints
      const ds: number[] = []
      for (const s of ['R', 'L'] as Side[]) {
        const h = Array.from({ length: N }, (_, f) => Math.min(J[`heel${s}`][3 * f + 2], J[`toe${s}`][3 * f + 2]))
        const th = [...h].sort((a, b) => a - b)[Math.floor(h.length * 0.05)] + 0.015
        for (const st of steps) if (st.side === s && st.k >= 1 && st.k <= form.steps.length - 2) {
          const m = Math.round(((st.on2 + st.off2) / 2) * fps)
          if (h[m] > th) continue
          let a = m
          while (a > 0 && h[a - 1] <= th) a--
          let b = m
          while (b < N - 1 && h[b + 1] <= th) b++
          ds.push((b - a + 1) / fps)
        }
      }
      return med(ds)
    })(),
    legRatio: Number(out.meta.scale) / Number(out.meta.scaleMean), sinkCm: med(sinks), footGapCm: med(gaps),
    shoeGapCm: med(sg), shoeMinCm: smin, jumpG: jump,
  }
}

function listRuns(): [string, string][] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim().split('/') as [string, string])
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
  return ids.flatMap((id) => SPEEDS.map((sp) => [id, sp] as [string, string]))
}

// ふつうと崩れを並べた静止画：行＝走り方、列＝右足の着地・接地の真ん中・離地（10秒あたりの1歩）。真横から
function montage(id: string, sp: string, forms: FormOut[]) {
  mkdirSync(PNG, { recursive: true })
  const tmp = join(PNG, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const rows: string[] = []
  for (const form of forms) {
    const st = form.steps.find((s) => s.side === 'R' && s.on2 > 10)!
    const fps = form.job.fps
    const frames = [st.on2, (st.on2 + st.off2) / 2, st.off2].map((t) => Math.round(t * fps) + 1)
    const blend = join(DIR, 'blend', `${id}T${sp}-${form.spec.key}.blend`)
    execFileSync(BIN, ['-b', blend, '--python', 'sim/blender/render.py', '--', tmp, String(form.job.floorZ), frames.join(','), 'side', '360x450', form.spec.key], { encoding: 'utf8', maxBuffer: 64 << 20 })
    const imgs = frames.map((f) => join(tmp, `${form.spec.key}_side_f${String(f).padStart(5, '0')}.png`))
    const row = join(tmp, `row-${form.spec.key}.png`)
    // 走り方の名前（英字のかぎ）とコマ番号は、render.py が画像の下に焼き込む（この ffmpeg には文字を書く drawtext がない）
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...imgs.flatMap((p) => ['-i', p]), '-filter_complex', '[0][1][2]hstack=inputs=3', row])
    rows.push(row)
  }
  const out = join(PNG, `${id}T${sp}-forms.png`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...rows.flatMap((p) => ['-i', p]), '-filter_complex', `${rows.map((_, i) => `[${i}]`).join('')}vstack=inputs=${rows.length}`, out])
  rmSync(tmp, { recursive: true })
  return out
}


// ---- アプリの値（腰スマホ）：仮想のスマホの値を、アプリの estimate・hipSink と、センサーランの waistGait（6秒の窓の上下の加速度の山）に通す ----
// 値は区間の中の1秒ごとの値の真ん中（npm run grade の「区間ごとの値」と同じ見方。接地の割合と山は waistGait の 6 秒の窓、ほかはアプリの4秒の窓。src/modes/phone/labValues.ts と同じ）
interface App {
  cad: number
  eff: number
  duty: number
  bounce: number
  braking: number
  sink: number
  peak: number
}
function appVals(ms: PhoneMeasure[], t0: number, t1: number): App {
  const acc: Record<string, number[]> = {}
  const push = (k: string, x: number | null | undefined) => {
    if (x !== null && x !== undefined && Number.isFinite(x)) (acc[k] ??= []).push(x)
  }
  let a4 = 0
  let a6 = 0
  let b = 0
  const w6 = WAIST_SIT.window
  for (let end = Math.max(ms[0].t, t0) + w6; end <= Math.min(ms[ms.length - 1].t, t1); end += 1) {
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a4].t > PHONE.window) a4++
    while (ms[b - 1].t - ms[a6].t > w6) a6++
    const buf = ms.slice(a4, b)
    const e0 = estimate(buf)
    const e = isRunning(e0, RUNNING.runSpm) ? e0 : null
    if (e) {
      push('cad', e.cadence)
      push('eff', e.contactMs)
      push('bounce', e.bounceCm)
      push('braking', e.brakingMs)
      push('sink', hipSink(buf)?.sinkCm)
    }
    const g = waistGait(ms.slice(a6, b))
    push('duty', g?.duty)
    push('peak', g?.peakG)
  }
  const m = (k: string) => (acc[k] ? med(acc[k]) : NaN)
  return { cad: m('cad'), eff: m('eff'), duty: m('duty'), bounce: m('bounce'), braking: m('braking'), sink: m('sink'), peak: m('peak') }
}
const APP_KEYS: { k: keyof App; name: string }[] = [
  { k: 'cad', name: 'ピッチ' },
  { k: 'eff', name: '有効接地時間' },
  { k: 'duty', name: '接地の割合（アプリ）' },
  { k: 'peak', name: '上下の加速度の山' },
  { k: 'bounce', name: '上下動' },
  { k: 'braking', name: 'ブレーキ（アプリ）' },
  { k: 'sink', name: '腰の沈み込み' },
]

// ---- 骨盤と重心の相対の動きの扱い（3通り） ----
// 腰スマホに届くのは骨盤の動き ＝ 重心の動き ＋ 骨盤と重心の相対の動き。崩れでこの相対の動きがどう変わるかは、データがない（仮定）。そこで3通り作って幅を出す：
//   G：今の作り方。相対の動き（と骨盤の向き）を、1歩の時間の伸び縮み G（新しい1歩の始まり → 元の着地）で読む。ピッチを変えない型では元の時刻のまま
//   W：相対の動き（と骨盤の向き）を、接地の伸び縮み（新しい接地 → 元の接地、新しい空中 → 元の空中）で読む
//   重心だけ：骨盤は重心とまったく同じに動き、回らない（comPhone。床反力 ÷ 体の重さ）
// 腰スマホの場所は2つ：印の点（左右の PSIS の真ん中）と、皮膚の点（Blender の体の腰の後ろの皮膚の面の場所を、骨盤に固く付けた点）。
// Blender の体は通さない（骨盤の骨は印に置くので、皮膚の面と骨盤の平行移動の差は 1mm より小さい。sim/result-blender-phone.md）。Blender の皮膚の面の値（G）は別に並べて確かめる
type Retimed = ReturnType<typeof retime>
type VKey = 'Gm' | 'Gs' | 'Wm' | 'Ws' | 'com'
const VARIANTS: { k: VKey; name: string }[] = [
  { k: 'Gm', name: 'G・印の点' },
  { k: 'Gs', name: 'G・皮膚の点' },
  { k: 'Wm', name: 'W・印の点' },
  { k: 'Ws', name: 'W・皮膚の点' },
  { k: 'com', name: '重心だけ' },
]
const lerpA = (x: ArrayLike<number>, u: number) => {
  const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
  const w = Math.min(1, Math.max(0, u - i))
  return x[i] + (x[i + 1] - x[i]) * w
}
function warpRun(run: PelvisRun, R: Retimed, tr: 'G' | 'W'): PelvisRun {
  const N = run.frames
  const fps = run.fps
  const rate = R.rate
  const names = Object.keys(run.pos) as PelvisMarker[]
  const cols = names.map((n) => [0, 1, 2].map((k) => Float64Array.from(run.pos[n], (p) => p[k])))
  const el = [0, 1, 2].map((r) => [0, 1, 2].map((c) => Float64Array.from(run.R, (M) => M[r][c])))
  const pos = Object.fromEntries(names.map((n) => [n, [] as V3[]])) as unknown as PelvisRun['pos']
  const Rn: Mat[] = []
  for (let f = 0; f < N; f++) {
    const t = f / fps
    const gG = R.Gmap(t)
    const g = tr === 'G' ? gG : R.Wmap(t)
    let sx = lerpA(R.dx, t * rate)
    let sz = lerpA(R.dz, t * rate)
    // W：重心は G のときと同じ（新しい床反力から積分した重心）で、相対の動きだけを g で読む＝ 骨盤(g) ＋ 重心の変わりぶん ＋（元の重心(G) − 元の重心(g)）
    if (tr === 'W') {
      sx += lerpA(R.comX0, gG * rate) - lerpA(R.comX0, g * rate)
      sz += lerpA(R.comZ0, gG * rate) - lerpA(R.comZ0, g * rate)
    }
    const u = g * fps
    names.forEach((n, i) => pos[n].push([lerpA(cols[i][0], u) + sx, lerpA(cols[i][1], u), lerpA(cols[i][2], u) + sz]))
    Rn.push(nearestRotation([0, 1, 2].map((r) => [0, 1, 2].map((c) => lerpA(el[r][c], u))) as Mat))
  }
  return { ...run, pos, R: Rn }
}
// 3通り × 2つの場所のアプリの値。R が null ならふつう（作り変えない）。seed：ふつうと崩れで同じ雑音の種
function appsOf(run: PelvisRun, F: Forces, R: Retimed | null, off: V3 | null, t0: number, t1: number, seed: number): Partial<Record<VKey, App>> {
  const o: PhoneOpts = { ...NOISE, seed, from: Math.max(0.05, t0 - 6), to: t1 }
  const out: Partial<Record<VKey, App>> = {}
  for (const tr of ['G', 'W'] as const) {
    const sm = smoothRun(R ? warpRun(run, R, tr) : run, CUT)
    out[`${tr}m`] = appVals(virtualPhone(sm, BACK, BASE, o).ms, t0, t1)
    if (off) out[`${tr}s`] = appVals(virtualPhone(sm, { ...BACK, off }, BASE, o).ms, t0, t1)
  }
  out.com = appVals(comPhone(F, BASE, o), t0, t1)
  return out
}
// 皮膚の点の場所：Blender の皮膚の面 − 印の左右の PSIS の真ん中 を、骨盤の向きで体の座標にしたもの（コマごとの真ん中）
function skinOffOf(run: PelvisRun, patch: V3[]): V3 {
  const xs: number[][] = [[], [], []]
  for (let f = 0; f < Math.min(run.frames, patch.length); f++) {
    const a = run.pos['R.PSIS'][f]
    const b = run.pos['L.PSIS'][f]
    const d = [0, 1, 2].map((k) => patch[f][k] - (a[k] + b[k]) / 2)
    const R = run.R[f]
    for (let k = 0; k < 3; k++) xs[k].push(R[0][k] * d[0] + R[1][k] * d[1] + R[2][k] * d[2])
  }
  return [med(xs[0]), med(xs[1]), med(xs[2])]
}
// 変わり（崩れ ÷ ふつう − 1）の、人の真ん中
const changeOf = (cs: Check[], normals: Check[], k: keyof App, v: VKey | 'bl') =>
  med(cs.map((c) => {
    const n = normals.find((x) => x.id === c.id && x.speed === c.speed)
    const a = c.apps[v]
    const b = n?.apps[v]
    return a && b ? a[k] / b[k] - 1 : NaN
  }).filter(Number.isFinite))

// ---- 作り方を本物で試す（Van Hooren 2024 のピッチを変えた走り） ----
interface VhPair {
  id: string
  cond: 'lowfreq' | 'highfreq'
  A: VhRun // 同じ人の、ベルトの速さがいちばん近いふつうの走り（±4% 以内。sim/phone-change.sim.ts と同じ選び方）
  B: VhRun
}
const VH_SPEEDS: [string, number][] = [['278ms', 2.78], ['3ms', 3.0], ['333ms', 3.33], ['4ms', 4.0], ['5ms', 5.0]]
const VH_SKIP = new Set(['Sub_06_278ms', 'Sub_12_4ms', 'Sub_18_5ms'])
function vhPairs(skipped: string[]): VhPair[] {
  const out: VhPair[] = []
  for (let s = 1; s <= 19; s++) {
    const id = `Sub_${String(s).padStart(2, '0')}`
    for (const cond of ['lowfreq', 'highfreq'] as const) {
      const p = join(VH_CAD, `${id}_${cond}.c3d`)
      if (!existsSync(p)) continue
      const B = loadVh(p)
      if (typeof B === 'string') {
        skipped.push(`${id} ${cond}：${B}`)
        continue
      }
      let A: VhRun | null = null
      const why: string[] = []
      for (const [k] of [...VH_SPEEDS].sort((a, b) => Math.abs(a[1] - B.belt) - Math.abs(b[1] - B.belt)).slice(0, 2)) {
        if (VH_SKIP.has(`${id}_${k}`)) {
          why.push(`${id}_${k} は印の欠けで除く`)
          continue
        }
        // ファイルの名前に ms が付かないものがある（例 Sub_12_333.c3d）
        const q = [join(VH, `${id}_${k}.c3d`), join(VH, `${id}_${k.replace('ms', '')}.c3d`)].find((x) => existsSync(x))
        if (!q) {
          why.push(`${id}_${k} のファイルがない`)
          continue
        }
        const a = loadVh(q)
        if (typeof a === 'string') {
          why.push(`${basename(q)}：${a}`)
          continue
        }
        if (Math.abs(a.belt / B.belt - 1) > 0.04) {
          why.push(`${basename(q)} はベルトの速さが ${fx((a.belt / B.belt - 1) * 100, 1)}% ちがう`)
          continue
        }
        if (!A || Math.abs(a.belt - B.belt) < Math.abs(A.belt - B.belt)) A = a
      }
      if (!A) {
        skipped.push(`${id} ${cond}：比べるふつうの走りが使えない（${why.join('、')}）`)
        continue
      }
      out.push({ id, cond, A, B })
    }
  }
  return out
}
// 床反力の1歩ごとの値（区間の中、真ん中）：接地・空中・1歩の時間（s）、上下の力の山（体重比）、ブレーキ（着地で落ちた速さ、m/s）
function forceStats(F: Forces, t0: number, t1: number) {
  const mass = F.bw / G
  const cs = F.contacts.filter((c) => c.on >= t0 && c.off <= t1)
  const r = { tc: [] as number[], tf: [] as number[], T: [] as number[], pk: [] as number[], br: [] as number[] }
  for (let k = 0; k + 1 < cs.length; k++) {
    const c = cs[k]
    r.tc.push(c.off - c.on)
    r.tf.push(cs[k + 1].on - c.off)
    r.T.push(cs[k + 1].on - c.on)
    let m = 0
    let J = 0
    let low = 0
    for (let i = Math.round(c.on * F.rate); i < Math.round(c.off * F.rate); i++) {
      m = Math.max(m, F.fz[i])
      J += F.fap[i] / F.rate
      low = Math.min(low, J)
    }
    r.pk.push(m / F.bw)
    r.br.push(-low / mass)
  }
  return { tc: med(r.tc), tf: med(r.tf), T: med(r.T), pk: med(r.pk), br: med(r.br) }
}
// 着地のかかとの前（脚の長さに対する比、1歩ごとの真ん中）：床反力の着地のコマで、低いほうのかかと − 左右の ASIS の真ん中（前後）
function heelOf(r: VhRun): number {
  const xs: number[] = []
  for (const c of r.F.contacts.filter((c) => c.on >= r.t0 && c.off <= r.t1)) {
    const f = Math.round(c.on * r.fps)
    const [hr, hl] = [r.mk('RHEE')[f], r.mk('LHEE')[f]]
    const lo = hr[1] < hl[1] ? hr : hl
    const am = (r.mk('RASIS')[f][0] + r.mk('LASIS')[f][0]) / 2
    if (Number.isFinite(lo[0]) && Number.isFinite(am)) xs.push((lo[0] - am) / 1000 / r.legLen)
  }
  return med(xs)
}
// 骨盤の前後の傾き（度、区間の平均）：左右の ASIS の真ん中 − 左右の PSIS の真ん中 の、水平からの下がり（前が下がると正）
function tiltOf(run: PelvisRun, t0: number, t1: number): number {
  const xs: number[] = []
  for (let f = Math.ceil(t0 * run.fps); f <= Math.floor(t1 * run.fps) && f < run.frames; f++) {
    const a = run.pos['R.ASIS'][f]
    const b = run.pos['L.ASIS'][f]
    const c = run.pos['R.PSIS'][f]
    const d = run.pos['L.PSIS'][f]
    const dx = (a[0] + b[0] - c[0] - d[0]) / 2
    const dz = (a[2] + b[2] - c[2] - d[2]) / 2
    xs.push((Math.atan2(-dz, dx) * 180) / Math.PI)
  }
  return xs.reduce((p, q) => p + q, 0) / xs.length
}
// ③ と同じ作り方（retime）で、ふつうの走り A から別の条件を当てる。床反力と時間の伸び縮みを返す（骨盤は warpRun で作る）
function constructVh(A: VhRun, spec: FormSpec, gain = BRAKE_GAIN): { R: Retimed; F: Forces; t0: number; t1: number } {
  const side: Side[] = A.F.contacts.map((_, k) => (k % 2 ? 'R' : 'L'))
  const R = retime(A.F, side, spec, { fps: A.fps, N: A.run.frames, speed: A.belt, legLen: A.legLen, hipH: A.hipH, brakeGain: gain })
  const F = forcesFrom(Array.from(R.fz), Array.from(R.fx), Array.from(A.F.fml, (x) => -x), A.F.rate)
  F.bw = A.F.bw
  // 使う区間：作り変えた歩のうち、A の区間に入るところ
  const t0 = Math.max(A.t0, R.steps[2].on2)
  const t1 = Math.min(A.t1, R.steps[R.K - 3].off2)
  return { R, F, t0, t1 }
}
const phoneOf = (run: PelvisRun, t0: number, t1: number, seed: number) =>
  virtualPhone(smoothRun(run, CUT), BACK, BASE, { ...NOISE, seed, from: Math.max(0.05, t0 - 6), to: t1 }).ms
const comOf = (F: Forces, t0: number, t1: number, seed: number) => comPhone(F, BASE, { ...NOISE, seed, from: Math.max(0.05, t0 - 6), to: t1 })

// ---- 本人の本物の記録（labValues.ts の区間ごとの値。npm run grade と同じ） ----
// 腰の沈み込みは、2026-11-17 より前の記録には1秒ごとの値がないので、生の値から出し直す（アプリと同じ：直近 PHONE.window 秒、走っている秒だけ）
type Vals = Partial<Record<keyof App, number>>
interface RealRec {
  name: string
  note: string // 参考にする理由など
  offsets: number[] // 試した時計のずれ（秒。最初が真ん中）
  jump: { d: number; strength: number } | null // ジャンプの「はい」から、記録で大きく動き始めるまで（秒）
  baseFrom: string
  base: Vals // 比べる相手の値（真ん中のずれ）
  rows: { label: string; kind: string; n: number; ch: Vals[] }[] // 変わり（ずれごと）
  noise: Record<keyof App, [number, number]> | null // ふつうの中の同じ長さの窓の変わりの 5〜95%
  noiseN: number
}
const toVals = (v: { cadence: number | null; contactMs: number | null; duty: number | null; peakG: number | null; bounceCm: number | null; brakingMs: number | null; sinkCm: number | null }): Vals => {
  const o: Vals = {}
  const set = (k: keyof App, x: number | null) => {
    if (x !== null && Number.isFinite(x)) o[k] = x
  }
  set('cad', v.cadence)
  set('eff', v.contactMs)
  set('duty', v.duty)
  set('peak', v.peakG)
  set('bounce', v.bounceCm)
  set('braking', v.brakingMs)
  set('sink', v.sinkCm)
  return o
}
function realRecord(name: string, drillPath: string, phonePath: string, o: { baseLabel?: string; note: string }): RealRec | string {
  if (!existsSync(drillPath) || !existsSync(phonePath)) return `${name}：記録のファイルがない（${RUNS_DIR}）`
  const drill = JSON.parse(readFileSync(drillPath, 'utf8')) as { sections: LabSection[]; jumpAt?: number }
  const phone = JSON.parse(readFileSync(phonePath, 'utf8')) as { log?: PhoneLog } & PhoneLog
  const log: PhoneLog = phone.log ?? phone
  const secs = labSeconds(phone)
  const ci = (n: string) => log.columns.indexOf(n)
  const [it, ix, iy, iz, igx, igy, igz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map(ci)
  const raw: PhoneMeasure[] = log.rows.map((r) => ({ t: r[it] as number, ax: r[ix] as number, ay: r[iy] as number, az: r[iz] as number, gx: (r[igx] as number) ?? undefined, gy: (r[igy] as number) ?? undefined, gz: (r[igz] as number) ?? undefined }))
  const st = log.secondColumns.indexOf('t')
  let a = 0
  let b = 0
  log.seconds.forEach((r, i) => {
    const t = r[st] as number
    while (b < raw.length && raw[b].t <= t) b++
    while (a < b && raw[a].t < t - PHONE.window) a++
    const buf = raw.slice(a, b)
    const e = buf.length > 50 ? estimate(buf) : null
    secs[i].sinkCm = e && isRunning(e, RUNNING.runSpm) ? hipSink(buf)?.sinkCm ?? null : null
  })
  const j = drill.jumpAt ? findJump(phone, drill.jumpAt) : null
  const jump = j ? { d: (j.T - drill.jumpAt!) / 1000, strength: j.strength } : null
  // 時計のずれ：「はい」から跳ぶまで 0.3〜0.8 秒（grade の説明）。真ん中 0.55 秒と両端で比べる。ジャンプが見つからなければ 0
  const offsets = jump && jump.strength >= 10 ? [jump.d - 0.55, jump.d - 0.8, jump.d - 0.3] : [0]
  let baseFrom = ''
  let base: Vals = {}
  let rowsOut: RealRec['rows'] = []
  let noise: RealRec['noise'] = null
  let noiseN = 0
  offsets.forEach((off, oi) => {
    const sections = drill.sections.map((x) => ({ ...x, start: x.start + off * 1000, end: x.end + off * 1000 }))
    const { base: lb, rows } = labRows(secs, sections)
    const shown = rows.filter((r) => r.kind === 'drill' || r.kind === 'gap' || (o.baseLabel && r.label === o.baseLabel))
    const bRow = o.baseLabel ? rows.find((r) => r.label === o.baseLabel) : null
    const bv: Vals = bRow ? toVals(bRow.v) : lb ? toVals(lb) : {}
    if (oi === 0) {
      baseFrom = bRow ? `${o.baseLabel}（${bRow.n}秒）` : lb ? `${lb.from}（${lb.n}秒）` : 'なし'
      base = bv
      rowsOut = shown.map((r) => ({ label: r.label, kind: r.kind, n: r.n, ch: [] }))
      // ふつうの中の、崩しと同じ長さ（値が出た秒の真ん中）の窓の変わり
      const len = Math.max(1, Math.round(med(shown.filter((r) => r.kind === 'drill').map((r) => r.n))))
      const bs = bRow ? sections.find((s) => s.name === o.baseLabel) : sections.find((s) => s.key === 'normal1')
      if (bs) {
        const skip = bRow ? LAB_SETTLE : Math.min(BASE_SKIP, (bs.end - bs.start) / 2000)
        const xs = secs.filter((x) => x.T >= bs.start + skip * 1000 && x.T < bs.end)
        const acc = Object.fromEntries(APP_KEYS.map((k) => [k.k, [] as number[]])) as Record<keyof App, number[]>
        for (let i = 0; i + len <= xs.length; i++) {
          const w = toVals({
            cadence: med(xs.slice(i, i + len).map((x) => x.cadence ?? NaN)), contactMs: med(xs.slice(i, i + len).map((x) => x.contactMs ?? NaN)),
            duty: med(xs.slice(i, i + len).map((x) => x.duty ?? NaN)), peakG: med(xs.slice(i, i + len).map((x) => x.peakG ?? NaN)),
            bounceCm: med(xs.slice(i, i + len).map((x) => x.bounceCm ?? NaN)), brakingMs: med(xs.slice(i, i + len).map((x) => x.brakingMs ?? NaN)),
            sinkCm: med(xs.slice(i, i + len).map((x) => x.sinkCm ?? NaN)),
          })
          for (const k of APP_KEYS) if (w[k.k] !== undefined && bv[k.k]) acc[k.k].push(w[k.k]! / bv[k.k]! - 1)
        }
        noise = Object.fromEntries(APP_KEYS.map((k) => [k.k, [q(acc[k.k], 0.05), q(acc[k.k], 0.95)]])) as RealRec['noise']
        noiseN = len
      }
    }
    shown.forEach((r, i) => {
      const v = toVals(r.v)
      const ch: Vals = {}
      for (const k of APP_KEYS) if (v[k.k] !== undefined && bv[k.k]) ch[k.k] = v[k.k]! / bv[k.k]! - 1
      if (rowsOut[i]) rowsOut[i].ch.push(ch)
    })
  })
  return { name, note: o.note, offsets, jump, baseFrom, base, rows: rowsOut, noise, noiseN }
}

const MARGIN_RUNS = (process.env.FORM_MARGIN_RUNS ?? ['RBDS002', 'RBDS010', 'RBDS020'].flatMap((id) => SPEEDS.map((sp) => `${id}/${sp}`)).join(',')).split(',').filter(Boolean)
const MARGIN_FORMS = ['normal', 'groucho2', 'grounded']

// 前の ③（コミットした版 36205d7 の sim/result-blender-form.md）の「作った動き」の表。流し直すと md は上書きされるので、ここに写しておく
const PREV_HEAD = ['走り方', '接地（ms）', '空中（ms）', '接地の割合（1歩あたり）', '重心の上下の振れ幅（cm）', '皮膚の面の沈み込み（cm）', 'ブレーキ（m/s）', '腰を下げた量（cm）', '接地の真ん中の膝の曲がり（度）']
const PREV_ROWS = [
  ['ふつう', '224', '125', '0.642', '8.47', '7.04', '0.210', '0.0', '50'],
  ['腰落ち 浅い', '276', '74', '0.788', '6.91', '6.93', '0.283', '-8.4', '69'],
  ['腰落ち 中', '301', '50', '0.856', '6.19', '6.81', '0.316', '-12.9', '77'],
  ['腰落ち 深い', '338', '19', '0.944', '5.33', '6.54', '0.332', '-17.0', '87'],
  ['弾む', '177', '171', '0.506', '9.92', '6.35', '0.142', '0.0', '53'],
  ['大きく弾む', '127', '221', '0.365', '11.38', '4.99', '0.076', '0.0', '56'],
  ['足を前に 少し', '243', '106', '0.691', '7.79', '7.12', '0.307', '-2.1', '55'],
  ['足を前に', '260', '90', '0.746', '7.14', '6.97', '0.416', '-5.4', '63'],
]

it('崩れた走りを Blender の体で作り、数が壊れていないか・本物とどう違うかを確かめる', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const pct = (x: number | undefined) => (x !== undefined && Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%` : '-')
  const nm = (s: FormSpec) => (s.key === 'over' ? `${s.name}（参考・根拠なし）` : s.name)

  // ---- 作り方を本物で試す（Van Hooren） ----
  const vhSkipped: string[] = []
  const pairs = existsSync(VH) && existsSync(VH_CAD) ? vhPairs(vhSkipped) : []
  const GAINS = [0, 0.25, 0.5, 0.75, 1]
  type Pred = 'stretch' | 'looG' | 'looW' | 'looCom' | 'ownG'
  interface VhOut {
    p: VhPair
    a: ReturnType<typeof forceStats>
    b: ReturnType<typeof forceStats>
    own: { rc: number; rp: number; fp: number }
    loo: { rc: number; rp: number; fp: number }
    brakeByGain: number[] // 作った床反力のブレーキ ÷ A のブレーキ（GAINS の順、本人の比）
    peakOwn: number // 作った床反力の力の山 ÷ A（本人の比、BRAKE_GAIN）
    appA: App
    comA: App
    appB: App
    pred: Record<Pred, App>
    tiltA: number
    tiltB: number
    heelA: number
    heelB: number
  }
  const vh: VhOut[] = []
  for (const p of pairs) {
    const a = forceStats(p.A.F, p.A.t0, p.A.t1)
    const b = forceStats(p.B.F, p.B.t0, p.B.t1)
    vh.push({ p, a, b, own: { rc: b.tc / a.tc, rp: b.pk / a.pk, fp: a.T / b.T }, loo: { rc: NaN, rp: NaN, fp: NaN }, brakeByGain: [], peakOwn: NaN,
      appA: appVals(phoneOf(p.A.run, p.A.t0, p.A.t1, 11), p.A.t0, p.A.t1), comA: appVals(comOf(p.A.F, p.A.t0, p.A.t1, 11), p.A.t0, p.A.t1),
      appB: appVals(phoneOf(p.B.run, p.B.t0, p.B.t1, 12), p.B.t0, p.B.t1), pred: {} as Record<Pred, App>, tiltA: tiltOf(p.A.run, p.A.t0, p.A.t1), tiltB: tiltOf(p.B.run, p.B.t0, p.B.t1), heelA: heelOf(p.A), heelB: heelOf(p.B) })
  }
  const specOf = (t: { rc: number; rp: number | null; fp: number }): FormSpec => ({ key: 'vh', name: 'vh', kind: 'stance', rc: t.rc, rp: t.rp, fp: t.fp, over: 0, paperSpeed: null, paper: {}, source: 'Van Hooren' })
  for (const x of vh) {
    // 本番と同じ形：自分を除いた、同じ条件のほかの人の比の真ん中を入れる
    const others = vh.filter((y) => y !== x && y.p.cond === x.p.cond)
    x.loo = { rc: med(others.map((y) => y.own.rc)), rp: med(others.map((y) => y.own.rp)), fp: med(others.map((y) => y.own.fp)) }
    const A = x.p.A
    const appC = (c: ReturnType<typeof constructVh>, tr: 'G' | 'W') => appVals(phoneOf(warpRun(A.run, c.R, tr), c.t0, c.t1, 11), c.t0, c.t1)
    const own = constructVh(A, specOf(x.own))
    x.peakOwn = forceStats(own.F, own.t0, own.t1).pk / x.a.pk
    x.pred.ownG = appC(own, 'G')
    const loo = constructVh(A, specOf(x.loo))
    x.pred.looG = appC(loo, 'G')
    x.pred.looW = appC(loo, 'W')
    x.pred.looCom = appVals(comOf(loo.F, loo.t0, loo.t1, 11), loo.t0, loo.t1)
    // ピッチの比で時間を伸ばすだけ（接地も 1 ÷ ピッチの比、力の山は合わせない）
    const str = constructVh(A, specOf({ rc: 1 / x.loo.fp, rp: null, fp: x.loo.fp }))
    x.pred.stretch = appC(str, 'G')
    x.brakeByGain = GAINS.map((g) => {
      const c = constructVh(A, specOf(x.own), g)
      return forceStats(c.F, c.t0, c.t1).br / x.a.br
    })
  }
  // 記録そのもの（大きい）は、ここから先は使わないので手放す（メモリが足りなくなった）
  for (const x of vh) x.p = { id: x.p.id, cond: x.p.cond } as VhPair
  const errOf = (gi: number) => med(vh.map((x) => Math.abs(x.brakeByGain[gi] - x.b.br / x.a.br)))

  // ---- 崩れた走りを作る ----
  const checks: Check[] = []
  const margin: { id: string; sp: string; key: string; m: number; clipped: number; errMm: number }[] = []
  const failed: string[] = []
  const sides: { id: string; sp: string; nonAlt: number; dOn: number; dOff: number }[] = []
  const skinOffs: V3[] = []
  const brakePeak: Record<string, number[]> = {}
  for (const [id, sp] of listRuns()) {
    let body
    let F0
    try {
      body = bodyJob(RBDS, id, sp)
      F0 = loadForces(RBDS, id, sp)
    } catch (err) {
      failed.push(`${id} 秒速${Number(sp) / 10}m：${(err as Error).message}`)
      continue
    }
    const render = RENDER.includes(`${id}/${sp}`)
    const forms: FormOut[] = []
    const seed = Number(id.slice(4)) * 10 + SPEEDS.indexOf(sp) + 1 // ふつうと崩れで同じ雑音の種
    let off: V3 | null = null
    for (const spec of FORMS) {
      try {
        const form = makeForm(body, F0, spec, Number(sp) / 10)
        const blend = render ? join(DIR, 'blend', `${id}T${sp}-${spec.key}.blend`) : null
        const out = runBlender(form.job as Job2, `${id}T${sp}-${spec.key}`, blend)
        const c = checkOf(id, sp, form, out)
        if (spec.kind === 'normal') {
          off = skinOffOf(body.run, out.v3('patch'))
          skinOffs.push(off)
        }
        const [s0, s1] = form.checks.span
        c.apps = { ...appsOf(body.run, spec.kind === 'normal' ? F0 : form.F, spec.kind === 'normal' ? null : form.R0, off, s0, s1, seed), bl: c.apps.bl }
        checks.push(c)
        forms.push(form)
        // ブレーキの山（前後の力のいちばん負）：作り変えた歩の、新 ÷ 元
        if (spec.kind !== 'normal') {
          const lowOf = (x: ArrayLike<number>, a: number, b: number) => {
            let m = 0
            for (let i = Math.ceil(a * F0.rate); i <= Math.floor(b * F0.rate); i++) m = Math.min(m, x[i])
            return m
          }
          const rs = form.steps.filter((st) => st.on2 >= s0 && st.off2 <= s1 && st.k >= 1 && st.k <= form.steps.length - 2).map((st) => lowOf(form.F.fap, st.on2, st.off2) / lowOf(F0.fap, st.on, st.off))
          ;(brakePeak[spec.key] ??= []).push(med(rs))
        }
        if (MARGIN_RUNS.includes(`${id}/${sp}`) && MARGIN_FORMS.includes(spec.key)) {
          const info = out.meta.ikInfo as Record<Side, { clipped: number; ankleErrMaxM: number }>
          margin.push({ id, sp, key: spec.key, m: 1.01, clipped: info.R.clipped + info.L.clipped, errMm: Math.max(info.R.ankleErrMaxM, info.L.ankleErrMaxM) * 1000 })
          const f2 = makeForm(body, F0, spec, Number(sp) / 10, { legMargin: 1.0 })
          const o2 = runBlender(f2.job as Job2, `${id}T${sp}-${spec.key}_m100`, null)
          const i2 = o2.meta.ikInfo as Record<Side, { clipped: number; ankleErrMaxM: number }>
          margin.push({ id, sp, key: spec.key, m: 1.0, clipped: i2.R.clipped + i2.L.clipped, errMm: Math.max(i2.R.ankleErrMaxM, i2.L.ankleErrMaxM) * 1000 })
        }
      } catch (err) {
        failed.push(`${id} 秒速${Number(sp) / 10}m ${spec.name}：${(err as Error).message.split('\n')[0]}`)
      }
    }
    const f0 = forms[0]
    if (f0) sides.push({ id, sp, nonAlt: f0.checks.sideNonAlt, dOn: f0.checks.footDOn, dOff: f0.checks.footDOff })
    if (render && forms.length === FORMS.length) montage(id, sp, forms)
    // 大きいもの（関節の列・床反力・時間の伸び縮み）は、ここから先は使わないので手放す（全部の走りで持つとメモリが足りなくなった）
    for (const c of checks) if (c.id === id && c.speed === sp) c.form = { ...c.form, job: undefined, F: undefined, R0: undefined, steps: [] } as unknown as FormOut
  }
  expect(checks.length).toBeGreaterThan(0)
  const runs = [...new Set(checks.map((c) => `${c.id}/${c.speed}`))]
  // 静止画は、描いたかどうかに関係なく、フォルダにあれば結果に書く
  const pngs = runs.map((r) => join(PNG, `${r.replace('/', 'T')}-forms.png`)).filter((p) => existsSync(p))
  const forms = FORMS.filter((f) => f.kind !== 'normal')
  const sel = (key: string, sp?: string) => checks.filter((c) => c.key === key && (!sp || c.speed === sp))
  const ratioCell = (cs: Check[], get: (c: Check) => [number, number]) => {
    const r = cs.map((c) => get(c)[1] / get(c)[0]).filter(Number.isFinite)
    return r.length ? `${fx(med(r), 3)}〔${fx(Math.min(...r), 3)}〜${fx(Math.max(...r), 3)}〕` : '-'
  }
  const normals = sel('normal')
  // 3通り × 2つの場所の変わりの幅と、向き（5つでそろうときだけ）
  const spread = (cs: Check[], k: keyof App) => {
    const xs = VARIANTS.map((v) => changeOf(cs, normals, k, v.k))
    const lo = Math.min(...xs)
    const hi = Math.max(...xs)
    // 0.1% より小さい変わりは向きと見ない（ピッチを変えない型のピッチなど、作り方で変わらない値）
    const dir = xs.every((x) => x > 0.001) ? '+' : xs.every((x) => x < -0.001) ? '−' : null
    return { xs, lo, hi, dir }
  }
  const sitOf = (cs: Check[], v: VKey) =>
    cs.filter((c) => {
      const n = normals.find((x) => x.id === c.id && x.speed === c.speed)
      const a = c.apps[v]
      const b = n?.apps[v]
      return a && b && (a.duty / b.duty - 1) * 100 >= WAIST_SIT.dutyPct && (a.peak / b.peak - 1) * 100 <= WAIST_SIT.peakPct
    }).length
  const recs = [
    realRecord('2026-11-09（腰の iPhone・ウエストポーチ、トレッドミル）', join(RUNS_DIR, 'drill-20261109-2046.json'), join(RUNS_DIR, 'rfc-phone-20261109-2046_phone-log-1794224760667.json'), { note: '' }),
    realRecord('2026-10-19（腰のファーウェイ、トレッドミル。参考）', join(RUNS_DIR, 'drill-20261019-1514.json'), join(RUNS_DIR, 'rfc-phone-20261019-1525_phone-log-1792391117821.json'), {
      baseLabel: 'ふつう（残り）',
      note: '参考：時速 8km、崩しの区間は一時停止からの走り出し、ジャンプが記録に見つからず時計を確かめられない。最初のふつうは使える秒が少なく、スマホの上向きが落ち着く前なので、崩しのあとのふつう（残り）を比べる相手にした',
    }),
  ]

  say('# 崩れた走りを Blender の体で作る（仮想実験 sim/blender-form.sim.ts）')
  say()
  say('研究データ（RBDS：Fukuchi 2017、トレッドミル）のふつうの走りから、同じ人・同じ速さのまま、接地・力の山・ピッチを論文などの比（人ごとの元の値に掛ける）で変えた走りを作り、' +
    '人ごとに合わせた Blender の体（MakeHuman の体、CC0、靴あり。sim/result-blender-phone.md）を動かした。作り方は sim/blender-form.ts の先頭。走り方の名前は、入れた変化そのもの。')
  say()
  say(`走り ${runs.length} 本（${[...new Set(checks.map((c) => c.id))].length} 人）× 走り方 ${FORMS.length} つ。${failed.length ? `作れなかったもの：${failed.join('、')}` : '全部作れた。'}`)
  say()
  say('**ここで作った崩れは、論文の比で作った動きで、本物の崩れた走りではない。** 腰スマホに届く違いは、作った床反力を2回積分した重心の変わりと、骨盤と重心の相対の動きの扱い（仮定）で決まる。' +
    'ピッチを変えない型は、今の作り方（G）では相対の動きは元の時刻のままで、重心の変わりだけが届く。ピッチを変える型は、相対の動きも時間で伸び縮みする。' +
    '相対の動きの扱いで、アプリの値の大きさも向きも変わるので（下の「アプリの値」）、**この実験からは向きしか言わず、大きさは言わない**。次の段（④）は「入れた変化が雑音の中で拾えるか」の感度の実験で、「着地を前に」は持ち込まない（根拠がない）。')
  say()

  say('## 走り方と、入れた変化の根拠')
  say()
  say('数の出どころは docs/research/groucho-sources.md（本文で確かめた数）と、Van Hooren 2024 の研究データ（下の節で測った）。')
  say()
  say('| 走り方（入れた変化） | 目標に入れた比 | 論文の速さ | 比の出どころ |')
  say('|---|---|---|---|')
  for (const s of forms) {
    const tg = s.kind === 'over' ? `着地を ${s.over} × 脚の長さ 前に（離地・ピッチは元のまま）。前後の力の式（決まり6）に ${BRAKE_GAIN} を掛ける` :
      [`接地 ×${fx(s.rc, 3)}`, s.rp !== null ? `上下の床反力の山 ×${fx(s.rp, 3)}（下げる向きだけ）` : null, `ピッチ ×${fx(s.fp, 3)}`].filter(Boolean).join('・')
    say(`| ${nm(s)}（${s.key}） | ${tg} | ${s.paperSpeed ? `秒速 ${fx(s.paperSpeed, 2)}m` : '-'} | ${s.source} |`)
  }
  say()
  say('- 「接地 +7%・力の山 −16%」「接地 +15%・力の山 −23%」は、膝を大げさに曲げる腰落ち（Groucho 型、Khassetarash 2026。深さは膝の角度ではなく力の山を 85%・75% に収めて決めた。図1に力の波の形があるが、図は見ていない）の比で作った。膝の曲がりは目標に入れていない（論文に数がない）')
  say('- 「空中をなくす」型（Bonnaerens 2022、秒速 2.1m。論文の接地の線は 20N）の比を当てても、RBDS の速さ（いちばん遅い秒速 2.5m でも）では空中が残る（下の表）。**空中がほぼ 0 になる走りは作れていない**ので、名前は入れた変化にした')
  say('- 力の山は、山が目標より大きいときだけ平らにして下げる（上げる向きには合わせない）。ピッチ −6% の目標 ×1.043 は、ピッチを下げて時間を伸ばしたときの山のままで、届いているかは下の表の「力の山」')
  say('- **「着地を脚の長さの 15% 前に」は参考（根拠なし）。** 作り方の決めごと（離地もピッチもそのまま、着地だけ前）から出る値で、論文にも記録にも、この形の走りの床反力の数はない。④ には持ち込まない')
  say('- 前の作り方からの変わり：腰落ちを uω0/g の倍（接地 +23%・+34%）から論文の接地・力の山の比に変えた。根拠のない段（深い腰落ち・大きく弾む・足を前に 少し）を外した。' +
    '「弾む」は、Lussiana 2019（人と人の比べ、接地 ×0.872・ピッチそのまま）では本人の記録（接地は縮まず、ピッチが下がる）と合わなかったので、Van Hooren のピッチを下げた走りの比（ピッチ −6%）に変えた')
  say()

  // ---- 論文の比と作った走り ----
  say('## 論文の比と、作った走りから測り直した比（速さごと）')
  say()
  say('作った走りの床反力から、作り変えた歩の接地（50N の線）・空中・1歩の時間・上下の床反力の山を測り直し、元の走りに対する比（人ごとの比の真ん中〔いちばん小さい〜大きい〕）を出した。値は3つに分けた：')
  say('- **目標**：作るときに合わせた値（接地・力の山・ピッチ）。論文と一致して当然')
  say('- **作り方から決まる**：空中・接地の割合は、接地とピッチから算数で決まる（空中 ＝ 1歩の時間 − 接地）。重心の上下の振れ幅・接地中の重心の下がりは、作った床反力を2回積分した値。膝・腰を下げた量は、体の脚が床に届くよう腰を下げた結果。どれも独立に確かめた値ではない')
  say('- **本物と比べた**：下の「本人の本物の記録と比べる」と「作り方を本物で試す」の節')
  say()
  say('接地の割合は、1ストライド（2歩）で割るところだけ論文と同じ（接地の線は 50N。Bonnaerens 2022 は 20N）。膝は、Blender の体の接地の真ん中の膝の曲がり（横から見た角度）の、ふつうとの差。' +
    '足の接地は、体の足裏の点（かかと・つま先の付け根の低いほう）が、その足のいちばん低いところから 1.5cm 以内の間（footContacts と同じ決め方）。')
  say()
  for (const s of forms) {
    say(`### ${nm(s)}（${s.source}）`)
    say()
    const pp = s.paper
    const tgt = (b: boolean) => (b ? '（目標）' : '（作り方から決まる）')
    say(`| 速さ | 人数 | 接地${tgt(s.kind === 'stance')} | 足の接地（体、作り方から決まる） | 力の山${tgt(s.rp !== null)} | ピッチ${tgt(s.kind === 'stance')} | 空中（算数で決まる） | 接地の割合 元→新（算数で決まる） | 重心の上下の振れ幅（作り方から決まる） | 接地中の重心の下がり（作り方から決まる） | 膝の曲がりの差（度、作り方から決まる） | 腰を下げた量（cm） |`)
    say('|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const sp of SPEEDS) {
      const cs = sel(s.key, sp)
      if (!cs.length) continue
      const nOf = (c: Check) => sel('normal', sp).find((n) => n.id === c.id)
      const kn = cs.map((c) => c.kneeStanceDeg - (nOf(c)?.kneeStanceDeg ?? NaN)).filter(Number.isFinite)
      const ft = cs.map((c) => c.footTc / (nOf(c)?.footTc ?? NaN)).filter(Number.isFinite)
      const extra = s.paperSpeed && Math.abs(Number(sp) / 10 - s.paperSpeed) > 0.3 ? '（外挿）' : ''
      say(`| 秒速${Number(sp) / 10}m${extra} | ${cs.length} | ${ratioCell(cs, (c) => c.form.checks.tc)} | ${fx(med(ft), 3)} | ${ratioCell(cs, (c) => c.form.checks.peak)} | ` +
        `${ratioCell(cs, (c) => [1 / c.form.checks.T[0], 1 / c.form.checks.T[1]])} | ${ratioCell(cs, (c) => c.form.checks.tf)}・新 ${fx(med(cs.map((c) => c.form.checks.tf[1])), 0)}ms | ` +
        `${fx(med(cs.map((c) => c.form.checks.duty[0])), 3)}→${fx(med(cs.map((c) => c.form.checks.duty[1])), 3)} | ${ratioCell(cs, (c) => c.form.checks.comRangeCm)} | ` +
        `${ratioCell(cs, (c) => c.form.checks.comDropCm)} | ${fx(med(kn), 1)} | ${fx(med(cs.map((c) => c.form.hDrop * 100)), 1)} |`)
    }
    const paperRow = [pp.contact ? fx(pp.contact, 3) : '-', '-', pp.peak ? fx(pp.peak, 3) : '-', pp.pitch ? fx(pp.pitch, 3) : '-', pp.flight ? fx(pp.flight, 3) : '-',
      pp.duty ? `${fx(pp.duty[0], 3)}→${fx(pp.duty[1], 3)}` : '-', '-', '-', s.key === 'grounded' ? '0（いちばん深い曲がりは変わらない）' : '-', '-']
    say(`| 論文・材料 | - | ${paperRow.join(' | ')} |`)
    say()
  }
  say('- 論文の数：Khassetarash 2026 の平均（接地 297/319/342ms、空中 64/33/22ms、ピッチ 166/171/165〔条件で有意な差なし〕、力の山 1757/1479/1354N、接地の割合 41/45/47%）。Bonnaerens 2022 表1。' +
    'ピッチ −6% の比は Van Hooren の研究データから（下の節）')
  say('- 床反力の接地（50N）と体の足の接地は、同じ伸ばし方でも伸びが違う（上の表の2つの列）。体の足は IK と時間の伸び縮みで置いたもので、足が床にある長さは床反力の接地ほど伸びていない')
  say('- 空中が論文と合わないのは、論文の人の空中が短く（64ms）、RBDS の人は長い（秒速 3.5m で 約125ms）ため。ピッチと接地を論文の比に合わせると、空中は算数で決まる')
  say('- 「外挿」：論文の速さから 0.3 m/s より離れた速さ')
  {
    const bp = brakePeak.over ?? []
    if (bp.length) say(`- 着地を前に（参考）のブレーキの山（前後の力のいちばん負、作り変えた歩の新 ÷ 元、走りごとの真ん中）：真ん中 ×${fx(med(bp), 2)}（${fx(Math.min(...bp), 2)}〜${fx(Math.max(...bp), 2)}）。` +
      `着地を前に出してもブレーキの山は${med(bp) < 1 ? '下がる' : '上がる'}。接地を伸ばして力を薄めたぶんと、決まり6 の数（${BRAKE_GAIN}）で決まる値で、本物の着地を前にした走りの数と比べていない`)
  }
  say()

  // ---- アプリの値（作り方の3通り） ----
  say('## アプリの値：骨盤と重心の相対の動きの扱い3通り × 腰スマホの場所2つ')
  say()
  say('作った走りとふつうの走りを、同じ腰スマホの道（雑音あり、かたく付けた形。雑音の乱数の種は、同じ人・同じ速さのふつうと崩れで同じ）でアプリ（estimate・hipSink・センサーランの waistGait）に通し、' +
    '同じ人のふつうに対する変わり（速さごとに、人の真ん中）を出した。相対の動きの扱い：')
  say('- **G**（今の作り方）：骨盤と重心の相対の動き・骨盤の向きを、1歩の時間の伸び縮み G で読む。ピッチを変えない型では元の時刻のまま')
  say('- **W**：相対の動き・骨盤の向きを、接地の伸び縮み（新しい接地 → 元の接地）で読む。重心は G と同じ')
  say('- **重心だけ**：腰スマホが重心とまったく同じに動き、回らない（床反力 ÷ 体の重さ）')
  say(`腰スマホの場所：印の点（左右の PSIS の真ん中）と、皮膚の点（Blender の体の腰の後ろの皮膚の面の場所を骨盤に固く付けた点。印の点からのずれは体の座標で 真ん中 ` +
    `前後 ${fx(med(skinOffs.map((o) => o[0])) * 100, 1)}・左右 ${fx(med(skinOffs.map((o) => o[1])) * 100, 1)}・上下 ${fx(med(skinOffs.map((o) => o[2])) * 100, 1)} cm）。` +
    'Blender の体は通していない（骨盤の骨は印に置くので、Blender の皮膚の面と骨盤に固く付けた点の差は小さい。下の「Blender の皮膚の面との差」で確かめた）。')
  say()
  say('値は「5つの変わりの、いちばん小さい〜大きい」。5つ全部が同じ向きのときだけ、向き（＋・−）を書いた。**大きさは扱いで大きく変わるので、言わない。**')
  say()
  say(`| 走り方（速さ） | ${APP_KEYS.map((k) => k.name).join(' | ')} | WAIST_SIT の決まりを満たす人（${VARIANTS.map((v) => v.name).join('／')}） |`)
  say(`|---|${APP_KEYS.map(() => '---').join('|')}|---|`)
  for (const s of forms)
    for (const sp of SPEEDS) {
      const cs = sel(s.key, sp)
      if (!cs.length) continue
      const cells = APP_KEYS.map((k) => {
        const r = spread(cs, k.k)
        return Math.max(Math.abs(r.lo), Math.abs(r.hi)) < 0.001 ? '0（作り方で変えない）' : `${pct(r.lo)}〜${pct(r.hi)}${r.dir ? `（${r.dir}）` : '（そろわない）'}`
      })
      say(`| ${nm(s)}（秒速${Number(sp) / 10}m） | ${cells.join(' | ')} | ${VARIANTS.map((v) => sitOf(cs, v.k)).join('／')}（${cs.length}人中） |`)
    }
  say()
  say(`- WAIST_SIT の決まり：人ごとの真ん中で、接地の割合 +${WAIST_SIT.dutyPct}% 以上かつ山 ${WAIST_SIT.peakPct}% 以下（見分けの値の線は、人ごとのばらつきが要るので使っていない）`)
  {
    // 5つの扱いの中で向きがそろった値
    const agree: string[] = []
    const split: string[] = []
    for (const s of forms.filter((f) => f.key !== 'over'))
      for (const k of APP_KEYS) {
        const sps = SPEEDS.filter((sp) => sel(s.key, sp).length)
        if (sps.every((sp) => Math.max(...spread(sel(s.key, sp), k.k).xs.map(Math.abs)) < 0.001)) continue // 作り方で変えない値
        const ds = sps.map((sp) => spread(sel(s.key, sp), k.k).dir)
        if (ds.every((d) => d && d === ds[0])) agree.push(`${s.name}の${k.name}（${ds[0]}）`)
        else split.push(`${s.name}の${k.name}`)
      }
    say(`- すべての速さ・5つの扱いで向きがそろった値（着地を前には除く）：${agree.join('、') || 'なし'}`)
    say(`- そろわなかった値：${split.join('、')}（作り方で変えない値〔ピッチを変えない型のピッチ〕は除く）`)
  }
  {
    // Blender の皮膚の面（G）と、骨盤に固く付けた皮膚の点（G）の差
    const d: number[] = []
    for (const s of forms)
      for (const k of APP_KEYS) {
        const cs = sel(s.key)
        for (const c of cs) {
          const n = normals.find((x) => x.id === c.id && x.speed === c.speed)
          if (!c.apps.bl || !c.apps.Gs || !n?.apps.bl || !n.apps.Gs) continue
          const x = c.apps.bl[k.k] / n.apps.bl[k.k] - (c.apps.Gs[k.k] / n.apps.Gs[k.k])
          if (Number.isFinite(x)) d.push(Math.abs(x))
        }
      }
    say(`- Blender の皮膚の面との差：Blender の体の皮膚の面（G）の変わりと、骨盤に固く付けた皮膚の点（G）の変わりの差の大きさ：真ん中 ${fx(med(d) * 100, 2)}%・95% ${fx(q(d, 0.95) * 100, 2)}%（全部の走り方・値・人）`)
  }
  say('- **アプリのブレーキは結論に使わない。** Van Hooren で向きが外れる（下の節）。ピッチを変えない型は、1歩の前後の力積を元のまま保つ作り方なので、ブレーキが変わらないのは作り方から決まる')
  say()

  // ---- 本人の本物の記録 ----
  say('## 本人の本物の記録と比べる（腰スマホのアプリの値）')
  say()
  say('本人の記録を、src/modes/phone/labValues.ts（npm run grade と同じ）で区間ごとの値（区間の中の1秒の値の真ん中、区間の始めの 8 秒は除く）にし、比べる相手（基準）に対する変わりを出した。' +
    '腰の沈み込みは、1秒ごとの値がない記録なので、生の値から出し直した（アプリと同じ：直近の窓、走っている秒だけ）。')
  say()
  for (const r of recs) {
    if (typeof r === 'string') {
      say(`- ${r}`)
      continue
    }
    say(`### ${r.name}`)
    say()
    if (r.note) say(`- ${r.note}`)
    say(`- 比べる相手：${r.baseFrom}。値：${APP_KEYS.map((k) => `${k.name} ${r.base[k.k] !== undefined ? fx(r.base[k.k]!, k.k === 'duty' ? 3 : k.k === 'peak' || k.k === 'braking' ? 2 : 1) : '—'}`).join('・')}`)
    say(r.jump ? `- 時計：ジャンプの「はい」から、スマホの記録で大きく動き始めるまで ${fx(r.jump.d, 2)} 秒（目立ち ${fx(r.jump.strength, 0)}）。` +
      `跳ぶまでの 0.3〜0.8 秒を引いて、スマホの時計のずれ ${fx(r.offsets[0], 2)} 秒（${fx(r.offsets[1], 2)}〜${fx(r.offsets[2], 2)} 秒）を入れた（npm run grade の --phone-offset と同じ）。表の〔 〕は、ずれを両端にしたときの幅` :
      '- 時計：ジャンプが記録に見つからず、確かめられない（ずれ 0 のまま）')
    say()
    say(`| 区間 | 値が出た秒 | ${APP_KEYS.map((k) => k.name).join(' | ')} |`)
    say(`|---|---|${APP_KEYS.map(() => '---').join('|')}|`)
    if (r.noise) say(`| ふつうの中の、同じ長さ（${r.noiseN}秒）の窓の変わり（5〜95%） | - | ${APP_KEYS.map((k) => `${pct(r.noise![k.k][0])}〜${pct(r.noise![k.k][1])}`).join(' | ')} |`)
    for (const row of r.rows) {
      const cell = (k: keyof App) => {
        const xs = row.ch.map((c) => c[k]).filter((x): x is number => x !== undefined)
        if (!xs.length) return '-'
        return xs.length > 1 ? `${pct(xs[0])}〔${pct(Math.min(...xs))}〜${pct(Math.max(...xs))}〕` : pct(xs[0])
      }
      say(`| ${row.label} | ${row.n} | ${APP_KEYS.map((k) => cell(k.k)).join(' | ')} |`)
    }
    say()
  }
  {
    const r = recs.find((x): x is RealRec => typeof x !== 'string' && !x.note)
    const ns = sel('normal', '25')
    const rng = (k: keyof App) => {
      const xs = ns.map((c) => c.apps.Gs?.[k]).filter((x): x is number => x !== undefined && Number.isFinite(x))
      return [Math.min(...xs), Math.max(...xs)]
    }
    if (r) {
      const outs = APP_KEYS.filter((k) => r.base[k.k] !== undefined).map((k) => {
        const [lo, hi] = rng(k.k)
        const v = r.base[k.k]!
        const d = k.k === 'duty' ? 3 : 2
        return `${k.name} ${fx(v, d)}（仮想 ${fx(lo, d)}〜${fx(hi, d)}${v < lo || v > hi ? '、幅の外' : ''}）`
      })
      say(`- 本人のふつうの値と、仮想の 28 人のふつう（秒速 2.5m、G・皮膚の点）の幅：${outs.join('・')}。幅の外の値は、作った走りの比を本人に当てはめられるかが分からない`)
    }
  }
  say('- 本物の記録の限界（作った走りと同じ重さで読む）：本人1人。崩しは1区間 15〜26秒で、わざとやったもの。付け方は「ゆるい」と判定された区間がある（11-09）。' +
    '猫背・頭を前に・胸を開くでも、有効接地・上下動などが腰落ちに近い向きに動くことがある（上の表）。' +
    `**WAIST_SIT の線（接地の割合 +${WAIST_SIT.dutyPct}%・山 ${WAIST_SIT.peakPct}%）は、この 11-09・10-19 の腰落ちの区間で決めた値なので、ここで当たっても別の証拠にならない**`)
  {
    // 作った「ピッチ −6%」と本人の「弾む」
    const r = recs.find((x): x is RealRec => typeof x !== 'string' && !x.note)
    const b = r ? r.rows.filter((x) => x.label.startsWith('弾む')) : []
    const cs = sel('bounce', '25')
    if (b.length && cs.length) {
      const sp = (k: keyof App) => spread(cs, k)
      const real = (k: keyof App) => b.map((x) => pct(x.ch[0][k])).join('・')
      const lowB = vh.filter((x) => x.p.cond === 'lowfreq').map((x) => x.appB.bounce / x.appA.bounce - 1)
      say(`- 本人の「弾む」（ピッチ ${real('cad')}、上下動 ${real('bounce')}、山 ${real('peak')}）と、作った「ピッチ −6%」（秒速 2.5m：ピッチ ${pct(sp('cad').lo)}〜${pct(sp('cad').hi)}、上下動 ${pct(sp('bounce').lo)}〜${pct(sp('bounce').hi)}、山 ${pct(sp('peak').lo)}〜${pct(sp('peak').hi)}）。` +
        `Van Hooren の本物のピッチを下げた走りでも、上下動は ${lowB.length ? pct(med(lowB)) : '-'}（人の真ん中）。本人の「弾む」は、ピッチを下げただけの走りより大きく上に跳んでいる見込み（人も測り方も違うので推測）。` +
        '**「弾む」を作る根拠は、記録以外に見つからなかった**（上に弾むよう指示された研究データ・論文の数を持っていない）。走り方は「ピッチ −6%」として残し、「弾む」とは呼ばない')
    }
  }
  say()
  // ---- 作り方を本物で試す ----
  say('## 作り方を本物で試す（Van Hooren 2024 のピッチを変えた走り）')
  say()
  say('同じ人・同じ速さで、ふつうの走り（A：5つの速さのうちベルトの速さが ±4% 以内でいちばん近いもの）と、ピッチを下げた（lowfreq）・上げた（highfreq）走り（B）がある。' +
    'A から ③ と同じ作り方（retime）で B を当て、本物の B の骨盤の印から作った腰スマホの値と比べた（腰スマホは印の点）。' +
    `人：${[...new Set(vh.map((x) => x.p.id))].length} 人（lowfreq ${vh.filter((x) => x.p.cond === 'lowfreq').length}・highfreq ${vh.filter((x) => x.p.cond === 'highfreq').length}）。` +
    `${vhSkipped.length ? `使えなかった：${vhSkipped.join('、')}` : ''}`)
  say()
  say('**ここで試したのはピッチを変えた走りだけ。** ピッチを変えない型（「接地 +7%・力の山 −16%」「接地 +15%・力の山 −23%」）の仮定（骨盤と重心の相対の動きを元の時刻のまま）は、同じ人が腰落ちした公開の研究データがないので試せていない。')
  say()
  if (vh.length) {
    const low = vh.filter((x) => x.p.cond === 'lowfreq')
    say(`- ピッチを下げた走りの比（人の比の真ん中、床反力から）：接地 ×${fx(med(low.map((x) => x.own.rc)), 3)}・力の山 ×${fx(med(low.map((x) => x.own.rp)), 3)}・ピッチ ×${fx(med(low.map((x) => x.own.fp)), 3)}・空中 ×${fx(med(low.map((x) => x.b.tf / x.a.tf)), 3)}。` +
      `作った「ピッチ −6%」に入れた比（VH_LOW：接地 ×${VH_LOW.rc}・力の山 ×${VH_LOW.rp}・ピッチ ×${VH_LOW.fp}）は、Sub_12 を入れる前の 17 人で測った値。今の人数で測り直した値との差は 0.006 より小さいことを確かめている（Blender の作り直しを避けるため、入れ直していない）`)
    for (const cond of ['lowfreq', 'highfreq'] as const) {
      const xs = vh.filter((x) => x.p.cond === cond)
      say(`- 力の山（${cond}）：本人の比を入れたときの目標 ×${fx(med(xs.map((x) => x.own.rp)), 3)}、作った床反力 ×${fx(med(xs.map((x) => x.peakOwn)), 3)}。` +
        `目標が 1 より大きい人 ${xs.filter((x) => x.own.rp > 1).length}/${xs.length} のうち、作った山が目標に 1% より足りない人 ${xs.filter((x) => x.own.rp > 1 && x.peakOwn < x.own.rp - 0.01).length}（山は下げる向きにしか合わせないため）`)
    }
    say()
    say('予想の比べ：本物の変わり（B ÷ A − 1）に対して、次の予想の差の大きさ（人の真ん中、%の差）と、向きが合った人。')
    say('- 何も変わらない：変わり 0')
    say('- 時間を伸ばすだけ：ピッチの比で1歩を伸ばし、接地も同じだけ伸ばす（力の山は合わせない）。比は、自分を除いたほかの人の真ん中')
    say('- 作り方（ほかの人の比）：③ と同じ作り方に、自分を除いたほかの人の比の真ん中を入れる（本番と同じ形）。相対の動きの扱いは G・W・重心だけ')
    say('- 作り方（本人の比）：その人の本物の比を入れたもの。相関が高く出るのは、本物の比を入れたから')
    say()
    const preds: { k: Pred | 'none'; name: string }[] = [
      { k: 'none', name: '何も変わらない' }, { k: 'stretch', name: '時間を伸ばすだけ' }, { k: 'looG', name: '作り方 G（ほかの人の比）' },
      { k: 'looW', name: '作り方 W（ほかの人の比）' }, { k: 'looCom', name: '作り方 重心だけ（ほかの人の比）' }, { k: 'ownG', name: '作り方 G（本人の比）' },
    ]
    const realCh = (x: VhOut, k: keyof App) => x.appB[k] / x.appA[k] - 1
    const predCh = (x: VhOut, p: Pred | 'none', k: keyof App) => (p === 'none' ? 0 : p === 'looCom' ? x.pred.looCom[k] / x.comA[k] - 1 : x.pred[p][k] / x.appA[k] - 1)
    const corr = (a: number[], b: number[]) => {
      const ma = mean(a)
      const mb = mean(b)
      let sab = 0
      let saa = 0
      let sbb = 0
      for (let i = 0; i < a.length; i++) {
        sab += (a[i] - ma) * (b[i] - mb)
        saa += (a[i] - ma) ** 2
        sbb += (b[i] - mb) ** 2
      }
      return sab / Math.sqrt(saa * sbb)
    }
    const best: Record<string, string[]> = {}
    say(`| 条件 | 値 | 本物の変わり（真ん中） | ${preds.map((p) => p.name).join(' | ')} | 相関（本人の比。本物を入れたので出る） |`)
    say(`|---|---|---|${preds.map(() => '---').join('|')}|---|`)
    for (const cond of ['lowfreq', 'highfreq'] as const) {
      const xs = vh.filter((x) => x.p.cond === cond)
      for (const k of APP_KEYS) {
        const ok = xs.filter((x) => Number.isFinite(realCh(x, k.k)))
        const errs = preds.map((p) => med(ok.map((x) => Math.abs(realCh(x, k.k) - predCh(x, p.k, k.k))).filter(Number.isFinite)))
        const agree = preds.map((p) => (p.k === 'none' ? null : ok.filter((x) => Math.sign(realCh(x, k.k)) === Math.sign(predCh(x, p.k, k.k))).length))
        // いちばん近い予想は、本物の比を入れない予想（本人の比を除く5つ）の中で選ぶ
        const bi = errs.reduce((a, e, i) => (preds[i].k !== 'ownG' && e < errs[a] ? i : a), 0)
        ;(best[preds[bi].name] ??= []).push(`${cond === 'lowfreq' ? '下げる' : '上げる'}・${k.name}`)
        const ownOk = ok.filter((x) => Number.isFinite(predCh(x, 'ownG', k.k)))
        say(`| ${cond === 'lowfreq' ? 'ピッチを下げる' : 'ピッチを上げる'} | ${k.name} | ${pct(med(ok.map((x) => realCh(x, k.k))))} | ` +
          `${preds.map((_, i) => `${fx(errs[i] * 100, 1)}%${agree[i] === null ? '' : `・${agree[i]}/${ok.length}`}${i === bi ? '（いちばん近い）' : ''}`).join(' | ')} | ` +
          `${fx(corr(ownOk.map((x) => realCh(x, k.k)), ownOk.map((x) => predCh(x, 'ownG', k.k))), 2)} |`)
      }
      const dt = xs.map((x) => x.tiltB - x.tiltA)
      say(`| ${cond === 'lowfreq' ? 'ピッチを下げる' : 'ピッチを上げる'} | 骨盤の前後の傾き（度、平均の変わり） | ${fx(med(dt), 2)}°（${fx(Math.min(...dt), 1)}〜${fx(Math.max(...dt), 1)}） | ${preds.map((p) => (p.k === 'looW' ? '0（向きを接地で読み直すだけで、平均は変えない）' : '0（向きは変えない）')).join(' | ')} | - |`)
    }
    say()
    say(`- 本物の比を入れない予想の中で、差がいちばん小さかった予想：${Object.entries(best).map(([k, v]) => `${k}（${v.length}：${v.join('、')}）`).join('。')}`)
    {
      const worse: string[] = []
      const better: string[] = []
      const same: string[] = []
      for (const cond of ['lowfreq', 'highfreq'] as const) {
        const xs = vh.filter((x) => x.p.cond === cond)
        for (const k of APP_KEYS) {
          const ok = xs.filter((x) => Number.isFinite(realCh(x, k.k)))
          const e = (p: Pred | 'none') => med(ok.map((x) => Math.abs(realCh(x, k.k) - predCh(x, p, k.k))).filter(Number.isFinite))
          const nm2 = `${cond === 'lowfreq' ? '下げる' : '上げる'}・${k.name}`
          const simple = Math.min(e('none'), e('stretch'))
          if (e('looG') > simple + 0.005) worse.push(nm2)
          else if (e('looG') < simple - 0.005) better.push(nm2)
          else same.push(nm2)
        }
      }
      say('- 作り方 G（ほかの人の比、本番と同じ形）と、単純な予想（「何も変わらない」と「時間を伸ばすだけ」の近いほう）の差の大きさを比べた（0.5% より大きい違いだけ数える）：' +
        `作り方のほうが近い ${better.join('、') || 'なし'}／同じくらい ${same.join('、') || 'なし'}／作り方のほうが外れる ${worse.join('、') || 'なし'}。` +
        '作り方のほうが近くない値では、作り方の仮定（相対の動きの扱い・力の形）が、時間を伸ばすだけの予想より本物を説明していない')
    }
    say('- ピッチ・上下動・腰の沈み込みは、入れたピッチと接地の比と、床反力の2回積分からほぼ決まる値で、作り方の予想が当たるのはほぼ当然（作り方から決まる）。上下の加速度の山（波の形）とブレーキ（前後の力）は、相対の動きと力の形の仮定に左右される')
    say(`- 前後の力の式（決まり6：足が前後にずれたぶん −上下の力 × ずれ ÷ 股関節の高さ）に掛ける数：${GAINS.join('・')} で作り比べ、作った床反力のブレーキの比と本物の比の差の大きさ（人の真ん中）：${GAINS.map((g, i) => `${g} → ${fx(errOf(i), 3)}`).join('、')}。` +
      `本物のブレーキの比は lowfreq ×${fx(med(low.map((x) => x.b.br / x.a.br)), 3)}・highfreq ×${fx(med(vh.filter((x) => x.p.cond === 'highfreq').map((x) => x.b.br / x.a.br)), 3)}。` +
      `作り方は BRAKE_GAIN ＝ ${BRAKE_GAIN}（blender-form.ts の定数。差がいちばん小さい数）。いちばん小さい差から 0.005 以内の数：${GAINS.filter((_, i) => errOf(i) <= Math.min(...GAINS.map((__, j) => errOf(j))) + 0.005).join('・')}。` +
      '**この数がどれかは決めきれない**（本物の比の人ごとのばらつきのほうが、数による差より大きい）')
    const dh = (c: string) => med(vh.filter((x) => x.p.cond === c).map((x) => x.heelB - x.heelA))
    say(`- この数で確かめられるのは、着地の位置の変わりが小さいところだけ（Van Hooren のピッチを変えた走りの、着地のかかとの前の変わりは、脚の長さの lowfreq ${pct(dh('lowfreq'))}・highfreq ${pct(dh('highfreq'))}〔人の真ん中〕）`)
  } else say('Van Hooren の研究データがない（VH_DIR・VH_CAD_DIR）ので、この節は飛ばした。')
  say()

  // ---- 数が壊れていないか ----
  say('## 数が壊れていないかの確かめ')
  say()
  say('ここの確かめは、作り方の計算が壊れていないか（位置が流れない・骨が伸びない・膝が逆に曲がらない・足が滑らない）を見るもので、本物の崩れに合っているかの確かめではない。' +
    '上下の加速度の平均が 0 になるのは、位置が流れなければ必ずそうなる。')
  say()
  const normalPeaks = normals.map((c) => c.peakG)
  const lo = Math.min(...normalPeaks)
  const hi = Math.max(...normalPeaks)
  say('| 走り方 | 新しい床反力の上下の平均 ÷ 体重（いちばん離れたもの） | 骨盤の上下の加速度の平均（m/s²、絶対値のいちばん大きい） | 上下の加速度の山（g、真ん中〔いちばん小さい〜大きい〕） | ふつうの走りの幅の外 | 骨盤の飛び：骨の上下の加速度のいちばん大きい（g、真ん中〔いちばん大きい〕） | 足の滑り 元 → 新（cm、真ん中／いちばん大きい） | 骨の長さのずれ（mm、いちばん大きい） | 足首が届かないコマ（走り数）・いちばん大きいずれ（mm） | 膝の逆曲がりのコマ | 接地中の靴の底 − 床（cm、真ん中〔いちばん小さい〜大きい〕） | 靴の底のいちばん低い − 床（cm） |')
  say('|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const s of FORMS) {
    const cs = sel(s.key)
    if (!cs.length) continue
    const fz = cs.map((c) => c.form.checks.meanFzBw)
    const worst = fz.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1)
    const out = cs.filter((c) => c.peakG < lo || c.peakG > hi).length
    const slip0 = cs.map((c) => c.form.checks.slipCm[0])
    const slip1 = cs.map((c) => c.form.checks.slipCm[1])
    say(`| ${nm(s)} | ${fx(worst, 4)} | ${fx(maxOf(cs.map((c) => Math.abs(c.meanAzMs2))), 3)} | ${fx(med(cs.map((c) => c.peakG)), 2)}〔${fx(Math.min(...cs.map((c) => c.peakG)), 2)}〜${fx(Math.max(...cs.map((c) => c.peakG)), 2)}〕 | ${out} / ${cs.length} | ` +
      `${fx(med(cs.map((c) => c.jumpG)), 2)}〔${fx(maxOf(cs.map((c) => c.jumpG)), 2)}〕 | ${fx(med(slip0), 1)}／${fx(maxOf(slip0), 1)} → ${fx(med(slip1), 1)}／${fx(maxOf(slip1), 1)} | ${fx(maxOf(cs.map((c) => c.boneMm)), 3)} | ` +
      `${cs.reduce((a, c) => a + c.clipped, 0)}（${cs.filter((c) => c.clipped > 0).length}）・${fx(maxOf(cs.map((c) => c.ankleErrMm)), 1)} | ${cs.reduce((a, c) => a + c.hyper, 0)} | ` +
      `${fx(med(cs.map((c) => c.shoeGapCm)), 1)}〔${fx(Math.min(...cs.map((c) => c.shoeGapCm)), 1)}〜${fx(Math.max(...cs.map((c) => c.shoeGapCm)), 1)}〕 | ${fx(Math.min(...cs.map((c) => c.shoeMinCm)), 1)} |`)
  }
  say()
  say(`- 上下の加速度の山（Blender の腰の後ろの皮膚の面、15Hz でならす）の「ふつうの走りの幅」：${fx(lo, 2)}〜${fx(hi, 2)} g（${normalPeaks.length} 本）。力の山を下げた走り方は、幅より下に出てよい`)
  say('- 骨盤の飛び：骨盤の骨の上下の位置の、コマごとの2回の差（ならさない）のいちばん大きい。ふつうの走りと同じくらいなら、作り方で骨盤がとぶところはない')
  say('- 足の滑り：接地中、かかと・つま先の付け根の下の点のうち床から 1.5cm 以内のコマで、(前後の位置 ＋ ベルトの速さ × 時刻) の幅')
  say()

  // ---- ふつうの膝 ----
  {
    const n = normals
    say('## ふつうの走りの膝（体とデータ）')
    say()
    say(`- 着地の膝の曲がり：体 ${fx(med(n.map((c) => c.kneeTdDeg)), 0)}°、データの関節 ${fx(med(n.map((c) => c.kneeDataTdDeg)), 0)}°（差の真ん中 ${fx(med(n.map((c) => c.kneeTdDeg - c.kneeDataTdDeg)), 1)}°、${fx(Math.min(...n.map((c) => c.kneeTdDeg - c.kneeDataTdDeg)), 1)}〜${fx(Math.max(...n.map((c) => c.kneeTdDeg - c.kneeDataTdDeg)), 1)}°）`)
    say(`- 接地の真ん中の膝の曲がり：体 ${fx(med(n.map((c) => c.kneeStanceDeg)), 0)}°、データの関節 ${fx(med(n.map((c) => c.kneeDataDeg)), 0)}°（差の真ん中 ${fx(med(n.map((c) => c.kneeStanceDeg - c.kneeDataDeg)), 1)}°）`)
    say(`- 体の脚（太もも＋すね）は、平均の骨の長さに合わせたときの 真ん中 ${fx(med(n.map((c) => c.legRatio)), 3)} 倍（元の走りの 股関節〜足首 の 99.5% × 1.01 に、足首の高さ合わせのぶんを足した長さ）。脚が長いぶん、IK で膝が深く曲がる`)
    say('- 腰の点（スマホ）は骨盤の骨に付くので、膝の曲がりは腰スマホの値には効かない。カメラの段（体を描いて骨格の推定に通す）では、膝の角度がデータとずれるので直す必要がある')
    say()
  }

  // ---- 脚の余り ----
  say('## 脚の長さの余り（1.01 倍）はまだ要るか')
  say()
  say('余りを 1.01 倍と 1.0 倍で作り比べ、IK で足首が届かなかったコマを数えた。' + `走り：${[...new Set(margin.map((m) => `${m.id} 秒速${Number(m.sp) / 10}m`))].join('・')}。`)
  say()
  say('| 走り方 | 余り | 足首が届かないコマ（合計／走り数） | いちばん大きいずれ（mm） |')
  say('|---|---|---|---|')
  for (const key of MARGIN_FORMS)
    for (const m of [1.01, 1.0]) {
      const xs = margin.filter((x) => x.key === key && x.m === m)
      if (!xs.length) continue
      say(`| ${FORMS.find((f) => f.key === key)!.name} | ${m} | ${xs.reduce((a, x) => a + x.clipped, 0)}／${xs.length} | ${fx(Math.max(...xs.map((x) => x.errMm)), 1)} |`)
    }
  say()

  // ---- 左右の足 ----
  say('## 接地を左右の足に分ける')
  say()
  say('RBDS の床反力は左右の足が分かれていない（トレッドミル1枚）。床反力の接地（50N を超える間）の真ん中で、足裏の点が低いほうの足を、その接地の足にした。')
  say()
  say(`- 左右が交互にならなかった接地：${sides.reduce((a, s) => a + s.nonAlt, 0)}（${sides.length} 本の走りの合計）`)
  say(`- 足の動きから見た着地 − 床反力の着地：真ん中 ${fx(med(sides.map((s) => s.dOn)), 0)}ms（走りごとの真ん中の、いちばん小さい〜大きい ${fx(Math.min(...sides.map((s) => s.dOn)), 0)}〜${fx(Math.max(...sides.map((s) => s.dOn)), 0)}ms）。` +
    `離地：${fx(med(sides.map((s) => s.dOff)), 0)}ms。左右を分けるのにだけ使い、接地の時刻は床反力のものを使う`)
  say()

  // ---- 前の ③ との比べ ----
  say('## 前の ③ との比べ')
  say()
  say('前の結果（コミットした版 36205d7 の表。sim の中に写して持っている。接地の割合は1歩あたり）：')
  say()
  say(`| ${PREV_HEAD.join(' | ')} |`)
  say(`|${PREV_HEAD.map(() => '---').join('|')}|`)
  for (const r of PREV_ROWS) say(`| ${r.join(' | ')} |`)
  say()
  say('今の結果（全部の走りの真ん中。接地の割合は1ストライドあたり。重心の下がりは床反力から）：')
  say()
  say('| 走り方 | 接地（ms） | 空中（ms） | 接地の割合 | 重心の上下の振れ幅（cm） | 接地中の重心の下がり（cm） | ブレーキ（m/s） | 腰を下げた量（cm） | 接地の真ん中の膝の曲がり（度） |')
  say('|---|---|---|---|---|---|---|---|---|')
  for (const s of FORMS) {
    const cs = sel(s.key)
    if (!cs.length) continue
    const ch = cs.map((c) => c.form.checks)
    say(`| ${nm(s)} | ${fx(med(ch.map((c) => c.tc[1])), 0)} | ${fx(med(ch.map((c) => c.tf[1])), 0)} | ${fx(med(ch.map((c) => c.duty[1])), 3)} | ${fx(med(ch.map((c) => c.comRangeCm[1])), 2)} | ` +
      `${fx(med(ch.map((c) => c.comDropCm[1])), 2)} | ${fx(med(ch.map((c) => c.brake[1])), 3)} | ${fx(med(cs.map((c) => c.form.hDrop * 100)), 1)} | ${fx(med(cs.map((c) => c.kneeStanceDeg)), 0)} |`)
  }
  say()

  if (pngs.length) {
    say('## 静止画')
    say()
    say(`ふつうと崩れを並べた静止画（行＝走り方、列＝右足の着地・接地の真ん中・離地、真横から）：${pngs.map((p) => p.replace(homedir(), '~')).join('、')}（リポジトリには置かない）。`)
    say()
  }

  say('## 限界（この実験で分からないこと）')
  say()
  say('- 骨盤と重心の相対の動きが崩れでどう変わるかは、データがない。3通り（G・W・重心だけ）で、アプリの値の大きさも向きも変わる。ここからは向きしか言わない')
  say('- ピッチを変えない型では、G の骨盤の向きは元と同じ（G が恒等）。ジャイロ・骨盤の傾きの値に崩れの情報はない（本物はピッチを下げると骨盤の前後の傾きが変わる：上の「作り方を本物で試す」）')
  say('- 力の形は、元の形を伸ばして F^γ で平らにしただけ（山は下げる向きにしか合わせない）。本物の力の波の形とは違うはず。左右の力は元の時刻のまま')
  say('- 床反力の接地と、体の足の接地の伸びが違う（上の表）')
  say('- 膝の曲がりは目標に入れていない。Groucho 型の「膝を大げさに曲げる」の大きさは、論文に数がない（McMahon 1987 の本文は読めていない）。体の膝は、ふつうの走りでもデータより深く曲がる（上の「ふつうの走りの膝」）')
  say('- 作り方を本物で試せたのは、ピッチを変えた走りだけ。ピッチを変えない型（接地 +7%・+15%）の仮定は試せていない')
  say('- 「着地を脚の長さの 15% 前に」は参考（根拠なし）。前後の力は、小さな着地の変わりで合わせた式の外挿')
  say('- 論文の速さ（秒速 2.1〜2.8m）から離れた RBDS の速さでは、同じ比を掛けたのは外挿。本人の記録との比べは本人1人・わざとの数秒で、WAIST_SIT の線はその記録で決めた')
  say('- 体の形は、腰の幅・厚み・太ももとすねの割合と股関節の場所だけ人に合わせた（②）。靴は MakeHuman の素材')
  say()
  writeFileSync(OUT, lines.join('\n'))
  for (const c of checks) {
    expect(Math.abs(c.form.checks.meanFzBw - 1)).toBeLessThan(0.01)
    expect(c.boneMm).toBeLessThan(1)
  }
  if (vh.length) {
    // 「ピッチ −6%」に入れた比が、Van Hooren のデータから測り直した比と合うか
    const low = vh.filter((x) => x.p.cond === 'lowfreq')
    expect(Math.abs(med(low.map((x) => x.own.rc)) - VH_LOW.rc)).toBeLessThan(0.006)
    expect(Math.abs(med(low.map((x) => x.own.rp)) - VH_LOW.rp)).toBeLessThan(0.006)
    expect(Math.abs(med(low.map((x) => x.own.fp)) - VH_LOW.fp)).toBeLessThan(0.006)
    // BRAKE_GAIN が、0.5 や 1 より本物のブレーキに近いこと
    const gi = GAINS.indexOf(BRAKE_GAIN)
    expect(errOf(gi)).toBeLessThanOrEqual(Math.min(errOf(GAINS.indexOf(0.5)), errOf(GAINS.indexOf(1))))
  }
}, 8 * 3600_000)
