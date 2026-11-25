// 仮想実験（崩れた走りを、腰スマホのアプリで見分けられるか。④）：sim/blender-form.sim.ts（③）で Blender の体に作った崩れた走り
//   （腰落ち 3段・弾む 2段・足を前に出しすぎる 2段）の、腰の後ろの皮膚の面にスマホを付け、アプリの実際のコード
//   （phone-data.ts の virtualPhone・wobble.ts の wobblePhone → signal.ts の estimate・sink.ts の hipSink・side.ts の sideSplit・
//    sensor/waistSit.ts の waistGait と WAIST_SIT の決まり）に通して、同じ人の Blender のふつうの走りと見分けられるかを見る。
// 雑音を重ねる（どの雑音でも、まずふつうの走りどうしの外れ〔線を越えた〕を出す）：
//   L0 雑音だけ：かたく付けたスマホ。基準（ふつう）と比べる走りで、スマホの雑音の乱数だけ変える（phone.sim.ts と同じ実機なみの雑音）
//   L1 付け直し：基準はかたく付けた元の場所、比べる走りは場所をずらす（右・左・上・下へ 3cm、後ろへ 2cm。phone.sim.ts の ④ の「付け直しのずれ」と同じ）
//   L2 ふつうのベルト・L3 ゆるいポーチ：基準も比べる走りも、ベルト・ポーチの中で揺れるスマホ（wobble.ts。ばねの数は phone-wobble.sim.ts の LADDER と同じ）
//   人どうしのばらつき：(b) の決まった線で入る
// 見分けの2つの形：
//   (a) 同じ人のふつうからの変化（アプリは本人の走り出しを基準にするので、こちらが本線）：比べる走りの値 ÷ その人の基準 − 1。
//       基準はふつうの走りの前半（約12秒）、比べる走りは後半（約12秒）。ふつうどうしの差に、歩ごとの自然な揺れが入る
//   (b) 決まった線（人をまたぐ。速さごと）：比べる走りの値そのもの
//   線は、人を2つの組（番号の奇数・偶数、14人ずつ）に分け、片方の組で作って、もう片方で確かめる（入れ替えて両方）。
//   線の向きは、作る組での崩れの変化の真ん中の向き。線の場所は、作る組のふつうの走り（その雑音の段）のいちばん外（作る組では外れた声 0）。
//   確かめる組で、崩れの走りが線を越えた割合（当たり）と、ふつうの走りが線を越えた割合（外れた声）を出す
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-phone-form.sim.ts（結果は sim/result-blender-phone-form.md）
//   Blender の書き出しは ③ と同じ BLENDER_DIR/forms/ を使う（なければ Blender を動かす）。PHONE_FORM_RUNS：走りの組（既定 all）
import { expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { blenderOut, bodyJob, runFromPoint } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { deviceToBody, loadForces, smoothRun, virtualPhone, type PhoneOpts, type Place, type SmoothRun } from './phone-data'
import { trackOf, wobblePhone, type Mount } from './wobble'
import { RUNNING } from '../src/core/params'
import { dutyOf } from '../src/modes/phone/analyzer'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, type PhoneMeasure } from '../src/modes/phone/signal'
import { hipSink } from '../src/modes/phone/sink'
import { asymPct, sideSplit } from '../src/modes/phone/side'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { waistGait } from '../src/modes/sensor/waistSit'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-phone-form.md'
const RUNS = process.env.PHONE_FORM_RUNS ?? 'all'
const SPEEDS = ['25', '35', '45']

// phone.sim.ts と同じ決めごと（理由はそちら）
const CUT = 15
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
const BASE = deviceToBody([90, 0, -90])
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } } // runFromPoint で、6つの印の場所に皮膚の面の点を入れてあるので、これでその点になる
// 付け直しのずれ（phone.sim.ts の ④ と同じ。体の座標：x 前・y 左・z 上、m）
const SHIFTS: { key: string; name: string; off: V3 }[] = [
  { key: 'right3', name: '右へ 3cm', off: [0, -0.03, 0] },
  { key: 'left3', name: '左へ 3cm', off: [0, 0.03, 0] },
  { key: 'up3', name: '上へ 3cm', off: [0, 0, 0.03] },
  { key: 'down3', name: '下へ 3cm', off: [0, 0, -0.03] },
  { key: 'rear2', name: '後ろへ 2cm', off: [-0.02, 0, 0] },
]
// ベルト・ポーチ（phone-wobble.sim.ts の LADDER の snug・loose と同じ値。そちらは外に出していないので、ここに同じ値を書く）
const MM = 0.001
const DEG = Math.PI / 180
const mk = (fT: V3, zT: number, gapMm: V3, fR: V3, zR: number, gapDeg: number, leverCm: number): Mount => ({
  fT, zT: [zT, zT, zT], gapT: [gapMm[0] * MM, gapMm[1] * MM, gapMm[2] * MM], fR, zR: [zR, zR, zR], gapR: [gapDeg * DEG, gapDeg * DEG, gapDeg * DEG], lever: [0, 0, -leverCm / 100], rg: 0.045,
})
const SNUG = mk([17, 17, 15], 0.25, [0, 0, 0], [12, 12, 12], 0.25, 0, 2)
const LOOSE = mk([8, 8, 7], 0.15, [1.5, 1, 3], [6, 6, 6], 0.15, 2, 4)

type LevelKey = 'L0' | 'L1' | 'L2' | 'L3'
const LEVELS: { key: LevelKey; name: string }[] = [
  { key: 'L0', name: '雑音だけ（かたく付けたまま）' },
  { key: 'L1', name: '付け直し（場所を 2〜3cm ずらす）' },
  { key: 'L2', name: 'ふつうに締めたベルト' },
  { key: 'L3', name: 'ゆるいポーチ' },
]

// 見る値（アプリの値）。circ：③ で作るときに直接決めた量とほぼ同じもの（「分かれた」の根拠にしない）
interface Metric {
  key: string
  name: string
  d: number
  note: string
}
const METRICS: Metric[] = [
  { key: 'cadence', name: 'ピッチ', d: 1, note: '作るときに変えていない（同じなら、ピッチで見分けていない）' },
  { key: 'eff', name: '有効接地時間（contactMs）', d: 1, note: '接地の時間を作るときに直接変えた量に近い' },
  { key: 'duty', name: '接地の割合', d: 3, note: '接地の割合を作るときに直接変えた量に近い' },
  { key: 'bounce', name: '上下動（bounceCm）', d: 2, note: '弾むは重心の上下の振れ幅を直接決めた（循環）。腰落ち・足を前にでは直接は決めていないが、1歩の時間を保って接地を長くした（空中を短くした）ので、重心の上下の振れ幅は力学から必ず下がる（③ の表）。作り方から出てくる向きで、本物でそうなるかの確かめではない' },
  { key: 'braking', name: 'ブレーキ（brakingMs）', d: 3, note: '③ の「脚に沿う力」の近似で入れた変わり（近似どおりに出るか、の確かめにしかならない）' },
  { key: 'sink', name: '腰の沈み込み（sinkCm）', d: 2, note: '作った力の形から出てきた値' },
  { key: 'sinkCt', name: '着地から離地まで（sink.ts）', d: 0, note: '接地の時間に近い（循環に近い）' },
  { key: 'peak', name: '上下の加速度の山（waistGait の peakG）', d: 3, note: '接地の時間に合わせて力の大きさを tc/tc\' 倍にしたので、接地の割合とほぼ同じくらい作り方から決まる（循環）' },
  { key: 'index', name: '腰落ちの見分けの値（WAIST_SIT の index）', d: 2, note: '接地の割合と山を合わせた値（循環。(a) だけ）' },
  { key: 'asymStep', name: '左右差：1歩の時間（side.ts、%）', d: 2, note: '崩れは左右同じに作った（変わらないはず）' },
  { key: 'asymEff', name: '左右差：有効接地時間（side.ts、%）', d: 2, note: '崩れは左右同じに作った（変わらないはず）' },
]
const LINE_METRICS = METRICS.filter((m) => !['asymStep', 'asymEff'].includes(m.key))

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
const med = (a: number[]) => q(a, 0.5)
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const sg = (x: number, d: number) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(d) : '-')
const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

// ---- 1本のスマホの値から、アプリの値を出す ----
interface Vals {
  v: Record<string, number> // 窓の値の平均（index 以外）
  duty6: number[] // WAIST_SIT の窓（6秒）の1秒ごとの接地の割合
  peak6: number[]
}
function valsOf(ms: PhoneMeasure[], span: [number, number]): Vals {
  const acc: Record<string, number[]> = {}
  const push = (k: string, x: number | null | undefined) => {
    if (x !== null && x !== undefined && Number.isFinite(x)) (acc[k] ??= []).push(x)
  }
  const duty6: number[] = []
  const peak6: number[] = []
  let a4 = 0
  let a6 = 0
  let b = 0
  const w6 = WAIST_SIT.window
  for (let end = Math.max(ms[0].t, span[0]) + w6; end <= Math.min(ms[ms.length - 1].t, span[1]); end += 1) {
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a4].t > PHONE.window) a4++
    while (ms[b - 1].t - ms[a6].t > w6) a6++
    const buf = ms.slice(a4, b)
    const e0 = estimate(buf)
    const e = isRunning(e0, RUNNING.runSpm) ? e0 : null
    if (e) {
      push('cadence', e.cadence)
      push('eff', e.contactMs)
      push('duty', dutyOf(e))
      push('bounce', e.bounceCm)
      push('braking', e.brakingMs)
      const s = hipSink(buf)
      push('sink', s?.sinkCm)
      push('sinkCt', s?.contactMs)
      const sd = sideSplit(buf)
      if (sd) {
        push('asymStep', Math.abs(asymPct(sd.stepL, sd.stepR) ?? NaN))
        push('asymEff', Math.abs(asymPct(sd.effL, sd.effR) ?? NaN))
      }
    }
    const g = waistGait(ms.slice(a6, b))
    if (g) {
      duty6.push(g.duty)
      peak6.push(g.peakG)
      push('peak', g.peakG)
    } else {
      duty6.push(NaN)
      peak6.push(NaN)
    }
  }
  const v: Record<string, number> = {}
  for (const m of METRICS) v[m.key] = acc[m.key] ? mean(acc[m.key]) : NaN
  return { v, duty6, peak6 }
}

// WAIST_SIT の決まり（sensor/waistSit.ts の WaistSit と同じ式）：基準は、その人の同じ段のふつうの走りの真ん中。ばらつきは決めた値（sdDuty・sdPeak・sdComb）。
// 1秒ごとに 見分けの値 ≥ line、または 接地の割合 +dutyPct% 以上かつ山 peakPct% 以下 を満たした秒が、続けて hold − window + 1 秒あったら waist:sit
type SitOut = { index: number; event: boolean; dutyPct: number; peakPct: number; secRate: number; nSec: number }
function waistSitOf(base: Pick<Vals, 'duty6' | 'peak6'>, test: Pick<Vals, 'duty6' | 'peak6'>): SitOut {
  const rd = med(base.duty6)
  const rp = med(base.peak6)
  const P = WAIST_SIT
  let streak = 0
  let event = false
  const idx: number[] = []
  const dps: number[] = []
  const pps: number[] = []
  let nSit = 0
  for (let i = 0; i < test.duty6.length; i++) {
    const d = test.duty6[i]
    const p = test.peak6[i]
    if (!Number.isFinite(d) || !Number.isFinite(p)) {
      streak = 0
      continue
    }
    const dp = (d / rd - 1) * 100
    const pp = (p / rp - 1) * 100
    const index = ((d / rd - 1) / P.sdDuty - (p / rp - 1) / P.sdPeak) / P.sdComb
    idx.push(index)
    dps.push(dp)
    pps.push(pp)
    const sit = index >= P.line || (dp >= P.dutyPct && pp <= P.peakPct)
    if (sit) nSit++
    streak = sit ? streak + 1 : 0
    if (streak >= Math.max(1, P.hold - P.window + 1)) event = true
  }
  return { index: mean(idx), event, dutyPct: mean(dps), peakPct: mean(pps), secRate: idx.length ? nSit / idx.length : NaN, nSec: idx.length }
}

interface Sample {
  id: string
  subj: number
  speed: string
  form: string
  level: LevelKey
  variant: string // L1 では場所のずらし方
  v: Record<string, number> // 値そのもの
  rel: Record<string, number> // その人の基準からの変化（割合。index は差）
  sit: SitOut
}
// ふつうの走りの、基準（前半）と比べる走り（後半）の値（速さが変わったときの見積もりに使う）。かぎは 人/速さ/雑音の段
const RAW = new Map<string, { base: Vals; test: Vals }>()

function phoneOf(sm: SmoothRun, how: { place?: V3; mount?: Mount }, seed: number): PhoneMeasure[] {
  if (how.mount) return wobblePhone(trackOf(sm, BACK), { mount: how.mount }, BASE, { ...NOISE, seed }).ms
  return virtualPhone(sm, how.place ? { ...BACK, off: how.place } : BACK, BASE, { ...NOISE, seed }).ms
}

function oneRun(id: string, sp: string, failed: string[]): Sample[] {
  const subj = Number(id.slice(4))
  const s1 = subj * 10 + SPEEDS.indexOf(sp) + 1 // 基準の雑音の種（phone.sim.ts と同じ）
  const s2 = s1 + 500 // 比べる走りの雑音の種
  const body = bodyJob(RBDS!, id, sp)
  const F0 = loadForces(RBDS!, id, sp)
  const out: Sample[] = []
  let baseVals: Record<'L0' | 'L2' | 'L3', Vals> | null = null
  for (const spec of FORMS) {
    let form
    try {
      form = makeForm(body, F0, spec, Number(sp) / 10)
    } catch (err) {
      failed.push(`${id} 秒速${Number(sp) / 10}m ${spec.name}：${(err as Error).message}`)
      continue
    }
    const o = blenderOut({ bin: BIN, dir: join(DIR, 'forms'), work: DIR, job: form.job, tag: `${id}T${sp}-${spec.key}` })
    const sm = smoothRun(runFromPoint(o.v3('patch'), o.mat('pelvis'), form.job.fps), CUT)
    // 基準は、ふつうの走りの作り変えた範囲の前半。比べる走り（ふつう・崩れ）は後半。同じ歩どうしで比べると、ふつうの走りの自然な揺れ
    // （歩ごとのばらつき）が入らず、雑音がスマホの乱数だけになって、ふつうどうしの差が 1% 以下と小さすぎた
    const [a0, b0] = form.checks.span
    const mid = (a0 + b0) / 2
    const first: [number, number] = [a0, mid]
    const span: [number, number] = [mid, b0]
    if (spec.key === 'normal')
      baseVals = { L0: valsOf(phoneOf(sm, {}, s1), first), L2: valsOf(phoneOf(sm, { mount: SNUG }, s1), first), L3: valsOf(phoneOf(sm, { mount: LOOSE }, s1), first) }
    if (!baseVals) break
    const add = (level: LevelKey, variant: string, vals: Vals) => {
      const base = baseVals![level === 'L1' ? 'L0' : level]
      const rel: Record<string, number> = {}
      for (const m of METRICS) rel[m.key] = m.key.startsWith('asym') ? vals.v[m.key] - base.v[m.key] : vals.v[m.key] / base.v[m.key] - 1
      const sit = waistSitOf(base, vals)
      rel.index = sit.index
      if (spec.key === 'normal' && level !== 'L1') RAW.set(`${id}/${sp}/${level}`, { base, test: vals })
      out.push({ id, subj, speed: sp, form: spec.key, level, variant, v: { ...vals.v, index: sit.index }, rel, sit })
    }
    add('L0', '-', valsOf(phoneOf(sm, {}, s2), span))
    for (const sh of SHIFTS) add('L1', sh.key, valsOf(phoneOf(sm, { place: sh.off }, s2), span))
    add('L2', '-', valsOf(phoneOf(sm, { mount: SNUG }, s2), span))
    add('L3', '-', valsOf(phoneOf(sm, { mount: LOOSE }, s2), span))
  }
  return out
}

function listRuns(): [string, string][] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim().split('/') as [string, string])
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
  return ids.flatMap((id) => SPEEDS.map((sp) => [id, sp] as [string, string]))
}

// ---- 線を作って、別の人で確かめる ----
interface Judge {
  hit: number // 確かめる組で、崩れが線を越えた割合
  fa: number // 確かめる組で、ふつうが線を越えた割合（外れた声）
  nHit: number
  nFa: number
  dir: number
}
// get：その sample の値（(a) は rel、(b) は v）。group：速さごとに線を作るなら速さ
function crossJudge(samples: Sample[], form: string, level: LevelKey, metric: string, mode: 'a' | 'b', speed?: string): Judge {
  const get = (s: Sample) => (mode === 'a' ? s.rel[metric] : s.v[metric])
  const pick = (f: string, half: number) =>
    samples.filter((s) => s.form === f && s.level === level && (speed ? s.speed === speed : true) && s.subj % 2 === half && Number.isFinite(get(s)))
  let hit = 0
  let nHit = 0
  let fa = 0
  let nFa = 0
  let dirSum = 0
  for (const train of [0, 1]) {
    const test = 1 - train
    const trF = pick(form, train)
    const trN = pick('normal', train)
    if (!trF.length || !trN.length) continue
    // 向き：(a) は変化の真ん中の向き、(b) は 崩れの真ん中 − ふつうの真ん中 の向き
    const dir = Math.sign(mode === 'a' ? med(trF.map(get)) : med(trF.map(get)) - med(trN.map(get))) || 1
    dirSum += dir
    const line = Math.max(...trN.map((s) => dir * get(s)))
    for (const s of pick(form, test)) {
      nHit++
      if (dir * get(s) > line) hit++
    }
    for (const s of pick('normal', test)) {
      nFa++
      if (dir * get(s) > line) fa++
    }
  }
  return { hit: nHit ? hit / nHit : NaN, fa: nFa ? fa / nFa : NaN, nHit, nFa, dir: Math.sign(dirSum) }
}

it('崩れた走りを、腰スマホのアプリで見分けられるか', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const samples: Sample[] = []
  const failed: string[] = []
  for (const [id, sp] of listRuns()) {
    try {
      samples.push(...oneRun(id, sp, failed))
    } catch (err) {
      failed.push(`${id} 秒速${Number(sp) / 10}m：${(err as Error).message.split('\n')[0]}`)
    }
  }
  expect(samples.length).toBeGreaterThan(0)
  const forms = FORMS.filter((f) => f.key !== 'normal')
  const name = (k: string) => FORMS.find((f) => f.key === k)!.name
  const sel = (form: string, level: LevelKey, speed?: string) => samples.filter((s) => s.form === form && s.level === level && (!speed || s.speed === speed))

  say('# 崩れた走りを、腰スマホのアプリで見分けられるか（仮想実験 sim/blender-phone-form.sim.ts）')
  say()
  say('**ここの崩れは、論文の数（と本人の記録）から Blender の体に作った動きで、本物の崩れた走りではない。見分けられても、本物で見分けられるとは限らない。' +
    '本物の答え合わせは、本人の /lab/ の記録（まだない）で行う。** 崩れの作り方と根拠は sim/result-blender-form.md（③）。')
  say()
  say('スマホは Blender の体の腰の後ろの皮膚の面（半径 3cm の頂点の平均）に、縦向き・画面を後ろに付けた。アプリの実際のコード（estimate・hipSink・sideSplit、センサーランの waistGait と WAIST_SIT の決まり）に通し、' +
    `作り変えた範囲の後半の窓だけ（約12秒）の平均を、その走りの値にした。基準は、その人の Blender のふつうの走りの前半（約12秒。同じ雑音の段、別の雑音の乱数）。${failed.length ? `作れなかった走り：${failed.length} 件（③ と同じ。下の人数の表）。` : ''}`)
  say()

  // ---- 頭：腰の沈み込みと WAIST_SIT の向き ----
  say('## 先に：腰落ちで、腰の沈み込み（sinkCm）と WAIST_SIT はどちらへ動くか')
  say()
  say('雑音だけ（L0）・ふつうに締めたベルト（L2）での、同じ人のふつうからの変化の真ん中（人と速さをまたいだ真ん中）。WAIST_SIT は、いまの記録だけの決まり（params.ts の WAIST_SIT：見分けの値 ≥ 3、または 接地の割合 +8% 以上かつ山 −9% 以下 が、続けて 5秒）で waist:sit が出た走りの割合。')
  say()
  say('| 走り方 | 雑音の段 | 本数 | 腰の沈み込み | 上下動 | 接地の割合 | 上下の加速度の山 | 見分けの値（真ん中） | waist:sit が出た走り |')
  say('|---|---|---|---|---|---|---|---|---|')
  for (const f of ['normal', 'sit1', 'sit2', 'sit3', 'bounce1', 'bounce2', 'over1', 'over2'])
    for (const level of ['L0', 'L2'] as LevelKey[]) {
      const ss = sel(f, level)
      if (!ss.length) continue
      say(`| ${name(f)} | ${level} | ${ss.length} | ${sg(med(ss.map((s) => s.rel.sink)) * 100, 1)}% | ${sg(med(ss.map((s) => s.rel.bounce)) * 100, 1)}% | ${sg(med(ss.map((s) => s.rel.duty)) * 100, 1)}% | ` +
        `${sg(med(ss.map((s) => s.rel.peak)) * 100, 1)}% | ${fx(med(ss.map((s) => s.sit.index)), 2)} | ${pct(mean(ss.map((s) => (s.sit.event ? 1 : 0))))} |`)
    }
  say()
  {
    const s3 = sel('sit2', 'L0')
    const sinkDir = med(s3.map((s) => s.rel.sink))
    say(`- 腰の沈み込み（sinkCm）：腰落ち（中）で ${sg(sinkDir * 100, 1)}%。③ のとおり、作った腰落ちでは沈み込みは${sinkDir < 0 ? '**むしろ下がる**' : '上がる'}（接地が長くなり、力の山が下がるため）。「腰落ち＝沈み込みが大きい」とは言えない`)
    say(`- WAIST_SIT：腰落ちで、接地の割合は上がり（${sg(med(s3.map((s) => s.rel.duty)) * 100, 1)}%）、山は下がる（${sg(med(s3.map((s) => s.rel.peak)) * 100, 1)}%）。見分けの値は${med(s3.map((s) => s.sit.index)) > 0 ? '正（腰落ちの向き）に動き、逆向きにはならない' : '**逆向き（負）**に動く'}。弾むでは負（逆の向き）`)
    const ev = (f: string) => pct(mean(sel(f, 'L0').map((s) => (s.sit.event ? 1 : 0))))
    say(`- WAIST_SIT は腰落ちだけを見分けるものではない：waist:sit が出た走りは、腰落ち 浅い・中・深い ${ev('sit1')}・${ev('sit2')}・${ev('sit3')} に対して、足を前に 少し・足を前に ${ev('over1')}・${ev('over2')}（L0）。` +
      '足を前に出す走りも接地が長く山が下がるので、同じ向きに動く')
    const rate = (f: string) => sel(f, 'L0').map((x) => x.sit.secRate)
    const missHigh = (f: string) => sel(f, 'L0').filter((x) => !x.sit.event && x.sit.secRate >= 0.8).length
    const miss = (f: string) => sel(f, 'L0').filter((x) => !x.sit.event).length
    say(`- waist:sit が腰落ちで ${ev('sit1')}〜${ev('sit3')} にとどまった理由：比べた秒は1本 真ん中 ${fx(med(sel('sit2', 'L0').map((x) => x.sit.nSec)), 0)} 秒（6秒の窓が後半の約12秒に入るぶん）。` +
      `決まりを満たした秒の割合は、腰落ち 浅い・中・深いで 真ん中 ${pct(med(rate('sit1')))}・${pct(med(rate('sit2')))}・${pct(med(rate('sit3')))}。` +
      `出なかった走り（浅い・中・深い ${miss('sit1')}・${miss('sit2')}・${miss('sit3')} 本）のうち、満たした秒が 8割以上あったのに続けて5秒にならなかったのは ${missHigh('sit1')}・${missHigh('sit2')}・${missHigh('sit3')} 本。` +
      '出なかった走りの多くは、窓の短さではなく、1秒ごとの見分けの値が線（3）に届かない秒が多い（決まりそのもの）。比べる時間がアプリ（続けて10秒・基準は2分から1分）より短いことも、出にくい向きに効く')
  }
  say()

  // ---- 人数 ----
  say('## 人数（走り方 × 速さ）')
  say()
  say(`| 走り方 | ${SPEEDS.map((s) => `秒速${Number(s) / 10}m`).join(' | ')} |`)
  say(`|---|${SPEEDS.map(() => '---').join('|')}|`)
  for (const f of FORMS) say(`| ${f.name} | ${SPEEDS.map((sp) => new Set(sel(f.key, 'L0', sp).map((s) => s.id)).size).join(' | ')} |`)
  say()
  if (failed.length) {
    say(`作れなかった走り：${failed.map((f) => f.replace(/：.*/, '')).join('、')}（理由は result-blender-form.md）`)
    say()
  }

  // ---- ふつうの外れ ----
  say('## 雑音だけで、ふつうの走りはどれだけ動くか（先に）')
  say()
  say('同じ人のふつうの走りを、基準と別の雑音で測ったときの変化（割合。左右差は差、見分けの値はそのまま）。真ん中／絶対値の 95%。waist:sit はふつうの走りで出た割合（外れた声）。')
  say()
  say(`| 値 | ${LEVELS.map((l) => l.name).join(' | ')} |`)
  say(`|---|${LEVELS.map(() => '---').join('|')}|`)
  for (const m of METRICS) {
    const cells = LEVELS.map((l) => {
      const xs = sel('normal', l.key).map((s) => s.rel[m.key]).filter(Number.isFinite)
      const k = m.key.startsWith('asym') || m.key === 'index' ? 1 : 100
      const u = m.key.startsWith('asym') ? '' : m.key === 'index' ? '' : '%'
      return `${sg(med(xs) * k, 1)}${u}／${fx(q(xs.map(Math.abs), 0.95) * k, 1)}${u}`
    })
    say(`| ${m.name} | ${cells.join(' | ')} |`)
  }
  say(`| waist:sit が出た（外れた声） | ${LEVELS.map((l) => pct(mean(sel('normal', l.key).map((s) => (s.sit.event ? 1 : 0))))).join(' | ')} |`)
  say()

  // ---- (a) ----
  const judgeTable = (mode: 'a' | 'b') => {
    say(`| 走り方 | 値 | ${LEVELS.map((l) => l.name).join(' | ')} |`)
    say(`|---|---|${LEVELS.map(() => '---').join('|')}|`)
    for (const f of forms)
      for (const m of LINE_METRICS) {
        if (mode === 'b' && m.key === 'index') continue
        const cells = LEVELS.map((l) => {
          if (mode === 'a') {
            const j = crossJudge(samples, f.key, l.key, m.key, 'a')
            return `${pct(j.hit)}／${pct(j.fa)}${j.dir < 0 ? '（下）' : '（上）'}`
          }
          // (b)：速さごとに線を作り、合わせて数える
          let h = 0
          let nh = 0
          let fa = 0
          let nf = 0
          for (const sp of SPEEDS) {
            const j = crossJudge(samples, f.key, l.key, m.key, 'b', sp)
            if (!j.nHit) continue
            h += j.hit * j.nHit
            nh += j.nHit
            fa += j.fa * j.nFa
            nf += j.nFa
          }
          return `${pct(nh ? h / nh : NaN)}／${pct(nf ? fa / nf : NaN)}`
        })
        say(`| ${f.name} | ${m.name} | ${cells.join(' | ')} |`)
      }
    say()
  }
  say('## (a) 同じ人のふつうからの変化で見分ける（本線）')
  say()
  say('各欄は「当たり／外れた声」（確かめる組の割合。線は別の組の人で作った）と、線の向き（上・下）。当たり＝崩れの走りが線を越えた割合、外れた声＝ふつうの走りが線を越えた割合。' +
    '線は作る組のふつうの走りのいちばん外なので、作る組では外れた声 0。付け直し（L1）は、1人に5つの場所があるので本数が5倍。')
  say()
  judgeTable('a')

  say('## (b) 決まった線で見分ける（人をまたぐ。速さごとに線を作る）')
  say()
  say('値そのもので、速さごとに、作る組のふつうの走りのいちばん外に線を引いた。人どうしのばらつきが入る。各欄は「当たり／外れた声」。')
  say()
  judgeTable('b')

  // ---- 結論 ----
  // 値の分け方（循環）：
  //   made：作るときに決めた量から、ほぼそのまま決まる値。接地の割合・有効接地時間・着地から離地まで（接地の時間を決めた）、上下の加速度の山・腰落ちの見分けの値
  //         （接地の時間に合わせて力の大きさを tc/tc' 倍にしたので、山は接地の割合とほぼ同じくらい作り方から決まる。見分けの値は接地の割合と山を合わせたもの）、
  //         弾むの上下動（重心の振れ幅を決めた）
  //   follows：腰落ち・足を前にの上下動（直接は決めていないが、1歩の時間を保って空中を短くしたので、力学から必ず下がる向き）
  //   rest：腰の沈み込み・ブレーキ（ブレーキは ③ の近似どおりかの確かめ）
  const kindOf = (f: string, m: string): 'made' | 'follows' | 'rest' =>
    ['duty', 'eff', 'sinkCt', 'peak', 'index'].includes(m) || (f.startsWith('bounce') && m === 'bounce') ? 'made' : m === 'bounce' ? 'follows' : 'rest'
  const best = (f: string, level: LevelKey, mode: 'a' | 'b', allow: (m: string) => boolean) => {
    let b: { m: string; hit: number; fa: number } | null = null
    for (const m of LINE_METRICS) {
      if (!allow(m.key) || m.key === 'cadence' || (mode === 'b' && m.key === 'index')) continue
      let hit: number
      let fa: number
      if (mode === 'a') {
        const j = crossJudge(samples, f, level, m.key, 'a')
        hit = j.hit
        fa = j.fa
      } else {
        let h = 0
        let nh = 0
        let x = 0
        let nf = 0
        for (const sp of SPEEDS) {
          const j = crossJudge(samples, f, level, m.key, 'b', sp)
          if (!j.nHit) continue
          h += j.hit * j.nHit
          nh += j.nHit
          x += j.fa * j.nFa
          nf += j.nFa
        }
        hit = nh ? h / nh : NaN
        fa = nf ? x / nf : NaN
      }
      if (!(fa <= 0.05)) continue
      if (!b || hit > b.hit) b = { m: m.key, hit, fa }
    }
    return b
  }
  const short = (k: string) => METRICS.find((m) => m.key === k)!.name.replace(/（.*$/, '')
  say('## 結論：腰スマホの値は、どの崩れで、どの雑音まで動くか')
  say()
  say('**一文で：論文の数どおりに接地の時間が変わる崩れなら、腰スマホの値は、付け方のずれ・ポーチの揺れを越えて動く。アプリが本物の崩れを見分けられるかは、まだ分からない。** ' +
    'さらに、速さが変わっただけのふつうの走りでも同じ値が同じくらい動く（下の「速さが変わっただけで」）ので、速さを見張らずに声にすると外れる。')
  say()
  say('各欄は、外れた声が 5% 以下の値のうち、当たりがいちばん高い値と「当たり／外れた声」を、値の分け方ごとに並べた：' +
    '「作り方」＝作るときに決めた量からほぼそのまま決まる値（接地の割合・有効接地時間・着地から離地まで・上下の加速度の山・腰落ちの見分けの値、弾むの上下動）。' +
    '「必ず出る向き」＝腰落ち・足を前にの上下動（直接は決めていないが、空中を短くしたので力学から必ず下がる）。「残り」＝腰の沈み込み・ブレーキ（ブレーキは ③ の近似どおりかの確かめ）。' +
    '**雑音を越えて動く**＝当たり 80% 以上（作った崩れで値が雑音を越えて動いた、という意味で、本物の崩れを見分けられるという意味ではない）。ピッチは作るときに変えていないので使っていない。')
  say()
  say(`| 走り方 | ${LEVELS.map((l) => `${l.name}：(a) 同じ人の変化`).join(' | ')} | ${LEVELS.map((l) => `${l.name}：(b) 決まった線`).join(' | ')} |`)
  say(`|---|${LEVELS.map(() => '---').join('|')}|${LEVELS.map(() => '---').join('|')}|`)
  for (const f of forms) {
    const cell = (level: LevelKey, mode: 'a' | 'b') => {
      const t = (k: 'made' | 'follows' | 'rest', label: string) => {
        const b = best(f.key, level, mode, (m) => kindOf(f.key, m) === k)
        return b ? `${label}：${short(b.m)} ${pct(b.hit)}／${pct(b.fa)}${b.hit >= 0.8 ? ' **雑音を越えて動く**' : ''}` : `${label}：なし`
      }
      const parts = [t('made', '作り方')]
      if (!f.key.startsWith('bounce')) parts.push(t('follows', '必ず出る向き'))
      parts.push(t('rest', '残り'))
      return parts.join('<br>')
    }
    say(`| ${f.name} | ${LEVELS.map((l) => cell(l.key, 'a')).join(' | ')} | ${LEVELS.map((l) => cell(l.key, 'b')).join(' | ')} |`)
  }
  say()
  {
    const pk = (f: string) => med(sel(f, 'L0').map((x) => x.rel.peak)) * 100
    say(`- 上下の加速度の山の下がり（L0、同じ人のふつうからの変化の真ん中）：腰落ち 浅い ${sg(pk('sit1'), 1)}%・中 ${sg(pk('sit2'), 1)}%・深い ${sg(pk('sit3'), 1)}%。` +
      '作るときに使っていない Khassetarash & Edwards 2026（査読前）の上下の床反力の山の下がり（Groucho −15.8%・Ex Groucho −22.9%）と、浅い・中で同じくらいの大きさなので、作った崩れの大きさは論文から外れてはいない。' +
      'ただし、これは腰の皮膚の面の加速度と床反力という、別のものどうしの比べ')
  }
  say()

  // ---- 速さが変わっただけ ----
  // 外の腰スマホは、走っている途中で速さが変わる。同じ人のふつうの走りで、基準を速さ A（前半）、比べる走りを速さ B（後半）にして、
  // 結論の表と同じ線（作る組のふつうの走り〔同じ速さ〕のいちばん外。確かめる組の人で数える）を越えた割合を出す。
  // ±5%・±10% は、となりの速さとのあいだを直線でなぞった見積もり：比べる走りの値 ＝ 速さ A の後半の値 ×（1 ＋ f × (速さ B の後半 ÷ 速さ A の後半 − 1)）、
  // f ＝ 変える割合 × A ÷ |B − A|。WAIST_SIT は、速さ A の後半の1秒ごとの値に同じ倍をかけて、決まりを当てた（1秒ごとの揺れは速さ A のまま）
  const SP_METRICS = ['bounce', 'peak', 'duty', 'sink', 'eff']
  type SpeedRow = { label: string; rel: Record<string, number>; sit: SitOut; subj: number; level: LevelKey }
  const speedRows: SpeedRow[] = []
  for (const id of [...new Set(samples.map((x) => x.id))])
    for (const level of ['L0', 'L2', 'L3'] as LevelKey[])
      for (const A of SPEEDS)
        for (const B of SPEEDS) {
          if (A === B) continue
          const ra = RAW.get(`${id}/${A}/${level}`)
          const rb = RAW.get(`${id}/${B}/${level}`)
          if (!ra || !rb) continue
          const subj = Number(id.slice(4))
          const vA = Number(A) / 10
          const vB = Number(B) / 10
          const full: Record<string, number> = {}
          for (const m of SP_METRICS) full[m] = rb.test.v[m] / ra.base.v[m] - 1
          const sitF = waistSitOf(ra.base, rb.test)
          full.index = sitF.index
          speedRows.push({ label: `秒速${vA}→${vB}m`, rel: full, sit: sitF, subj, level })
          if (Math.abs(vB - vA) > 1.01) continue
          for (const p of [0.05, 0.1]) {
            const f = (p * vA) / Math.abs(vB - vA)
            const rel: Record<string, number> = {}
            for (const m of SP_METRICS) rel[m] = (ra.test.v[m] * (1 + f * (rb.test.v[m] / ra.test.v[m] - 1))) / ra.base.v[m] - 1
            const dd = med(rb.test.duty6) / med(ra.test.duty6) - 1
            const dp = med(rb.test.peak6) / med(ra.test.peak6) - 1
            const sit = waistSitOf(ra.base, { duty6: ra.test.duty6.map((x) => x * (1 + f * dd)), peak6: ra.test.peak6.map((x) => x * (1 + f * dp)) })
            rel.index = sit.index
            speedRows.push({ label: `速さ ${vB > vA ? '+' : '−'}${p * 100}%`, rel, sit, subj, level })
          }
        }
  // 線（作る組のふつうの走り〔同じ速さ〕のいちばん外）
  const lineOf = (level: LevelKey, metric: string, dir: number, train: number) =>
    Math.max(...samples.filter((x) => x.form === 'normal' && x.level === level && x.subj % 2 === train && Number.isFinite(x.rel[metric])).map((x) => dir * x.rel[metric]))
  const CHECKS: { key: string; name: string; m: string; dir: number }[] = [
    { key: 'bd', name: '上下動 ↓（腰落ち・足を前にの線）', m: 'bounce', dir: -1 },
    { key: 'pd', name: '上下の加速度の山 ↓（腰落ちの線）', m: 'peak', dir: -1 },
    { key: 'pu', name: '上下の加速度の山 ↑（弾むの線）', m: 'peak', dir: 1 },
    { key: 'iu', name: '見分けの値 ↑', m: 'index', dir: 1 },
  ]
  const over = (rows: { rel: Record<string, number>; subj: number; level: LevelKey }[], c: (typeof CHECKS)[number]) => {
    const xs = rows.filter((r) => Number.isFinite(r.rel[c.m]))
    if (!xs.length) return NaN
    return xs.filter((r) => c.dir * r.rel[c.m] > lineOf(r.level, c.m, c.dir, 1 - (r.subj % 2))).length / xs.length
  }
  const LABELS = ['秒速2.5→3.5m', '秒速3.5→4.5m', '秒速3.5→2.5m', '秒速4.5→3.5m', '秒速2.5→4.5m', '秒速4.5→2.5m', '速さ +10%', '速さ −10%', '速さ +5%', '速さ −5%']
  say('## 速さが変わっただけで、線を越えるか（ふつうの走りの外れた声。いちばん大事）')
  say()
  say('外の腰スマホは、走っている途中で速さが変わる。同じ人のふつうの走りで、基準を速さ A（前半）、比べる走りを速さ B（後半）にしたときの変化と、結論の表と同じ線を越えた割合を、' +
    '崩れの変化と同じ表に並べた（ふつうに締めたベルト L2）。各欄は「変化の真ん中／線を越えた割合」。waist:sit は出た割合。' +
    '±5%・±10% は、となりの速さ（1 m/s 差）とのあいだを直線でなぞった見積もり（研究データは3つの速さしかないため。限界に書いた）。')
  say()
  say(`| 比べたもの | 人数 | ${CHECKS.map((c) => c.name).join(' | ')} | waist:sit |`)
  say(`|---|---|${CHECKS.map(() => '---').join('|')}|---|`)
  const rowOut = (label: string, rows: { rel: Record<string, number>; subj: number; level: LevelKey; sit: SitOut }[]) =>
    say(`| ${label} | ${rows.length} | ${CHECKS.map((c) => `${sg(med(rows.map((r) => r.rel[c.m])) * (c.m === 'index' ? 1 : 100), 1)}${c.m === 'index' ? '' : '%'}／${pct(over(rows, c))}`).join(' | ')} | ${pct(mean(rows.map((r) => (r.sit.event ? 1 : 0))))} |`)
  for (const label of LABELS) {
    const rows = speedRows.filter((r) => r.label === label && r.level === 'L2')
    if (rows.length) rowOut(`ふつう：${label}`, rows)
  }
  rowOut('ふつう：同じ速さ', sel('normal', 'L2'))
  for (const f of forms) rowOut(`崩れ：${f.name}`, sel(f.key, 'L2'))
  say()
  say('雑音だけ（L0）・ゆるいポーチ（L3）でも、速さの変化で線を越えた割合（上下動 ↓・山 ↓・山 ↑・見分けの値 ↑・waist:sit）：')
  say()
  say('| 比べたもの | 雑音だけ（L0） | ゆるいポーチ（L3） |')
  say('|---|---|---|')
  for (const label of LABELS) {
    const cell = (level: LevelKey) => {
      const rows = speedRows.filter((r) => r.label === label && r.level === level)
      return rows.length ? `${CHECKS.map((c) => pct(over(rows, c))).join('・')}・${pct(mean(rows.map((r) => (r.sit.event ? 1 : 0))))}` : '-'
    }
    say(`| ${label} | ${cell('L0')} | ${cell('L3')} |`)
  }
  say()
  {
    const r10 = speedRows.filter((r) => r.level === 'L2' && (r.label === '速さ +10%' || r.label === '速さ −10%'))
    const r5 = speedRows.filter((r) => r.level === 'L2' && (r.label === '速さ +5%' || r.label === '速さ −5%'))
    say(`- 速さが ±10% 変わっただけで、上下動 ↓ の線を ${pct(over(r10, CHECKS[0]))}・山 ↓ を ${pct(over(r10, CHECKS[1]))}・山 ↑ を ${pct(over(r10, CHECKS[2]))}・見分けの値 ↑ を ${pct(over(r10, CHECKS[3]))} が越え、` +
      `waist:sit は ${pct(mean(r10.map((r) => (r.sit.event ? 1 : 0))))} で出た（±5% では ${pct(over(r5, CHECKS[0]))}・${pct(over(r5, CHECKS[1]))}・${pct(over(r5, CHECKS[2]))}・${pct(over(r5, CHECKS[3]))}・${pct(mean(r5.map((r) => (r.sit.event ? 1 : 0))))}）。` +
      '線は同じ速さのふつうの走りのいちばん外なので、速さが変わると、崩れでなくても越える。腰スマホで崩れを言うなら、速さ（足首のセンサー・GPS）を見張って、速さが変わった秒は比べない（WAIST_SIT の speedTol 8% と同じ考え）か、速さごとの基準が要る')
  }
  say()

  // ---- ゆるいポーチ ----
  say('## ゆるいポーチ（L3）が、ふつうのベルト（L2）より当たる理由')
  say()
  say('ゆるいほど雑音が大きいので、ふつうは当たりが下がるはず。崩れの変化（同じ人のふつうからの変化の真ん中）と、ふつうどうしの差の 95%（絶対値）を、段ごとに並べた。比＝崩れの変化 ÷ ふつうどうしの差の 95%。')
  say()
  say('| 走り方 | 値 | 雑音だけ L0：変化／ふつう 95%／比 | ふつうのベルト L2 | ゆるいポーチ L3 |')
  say('|---|---|---|---|---|')
  const amp: number[] = []
  for (const f of forms)
    for (const m of ['bounce', 'peak']) {
      const cells = (['L0', 'L2', 'L3'] as LevelKey[]).map((lv) => {
        const ch = med(sel(f.key, lv).map((x) => x.rel[m]))
        const nl = q(sel('normal', lv).map((x) => Math.abs(x.rel[m])), 0.95)
        return { ch, nl, txt: `${sg(ch * 100, 1)}%／${fx(nl * 100, 1)}%／${fx(Math.abs(ch) / nl, 1)}` }
      })
      amp.push(Math.abs(cells[2].ch) / Math.abs(cells[0].ch))
      say(`| ${f.name} | ${short(m)} | ${cells.map((c) => c.txt).join(' | ')} |`)
    }
  say()
  {
    const nl = (lv: LevelKey, m: string) => q(sel('normal', lv).map((x) => Math.abs(x.rel[m])), 0.95)
    say(`- ふつうどうしの差（95%）は、上下動で L0 ${fx(nl('L0', 'bounce') * 100, 1)}%・L2 ${fx(nl('L2', 'bounce') * 100, 1)}%・L3 ${fx(nl('L3', 'bounce') * 100, 1)}%、山で ${fx(nl('L0', 'peak') * 100, 1)}%・${fx(nl('L2', 'peak') * 100, 1)}%・${fx(nl('L3', 'peak') * 100, 1)}% で、` +
      'ゆるいポーチでもほとんど大きくならない。wobble.ts のポーチの揺れには乱数がなく（乱数はスマホの雑音だけ）、同じ骨盤の動きには毎回同じに揺れる「決まった応答」なので、' +
      '基準と比べる走りが同じばねの応答を持ち、変化の割合では打ち消し合う')
    say(`- 一方、崩れの変化の大きさは、ゆるいポーチで雑音だけのときの 真ん中 ${fx(med(amp), 2)} 倍（${fx(Math.min(...amp), 2)}〜${fx(Math.max(...amp), 2)} 倍）。` +
      '崩れで変わった力の形（接地の長さ・山の高さ）に、ばね（固有の周波数 7〜8Hz・あそびつき）が別の応え方をして、作り物の差を大きくしている見込み（推測。ばねの応答を1つずつ切って確かめてはいない）')
    say('- どちらも揺れのモデルの作り物で、本物のポーチは走るたびに中で違うように動く（乱数のような揺れ）はず。**ゆるいポーチ（L3）の当たりは根拠にしない。** 当たりの根拠にするのは、雑音だけ（L0）・付け直し（L1）・ふつうのベルト（L2）まで')
  }
  say()

  // ---- 取り違え ----
  say('## 取り違え：ある崩れの線で、ほかの崩れも線を越えるか（(a)、ふつうに締めたベルト L2）')
  say()
  say('行の崩れで、当たりがいちばん高い値（値の分け方は問わない）と線（作る組で作り、確かめる組で数える）を使ったとき、列の走り方が線を越えた割合。ふつうの列が外れた声。腰スマホが「どの崩れか」を言い分けられるかを見る。')
  say()
  say(`| 線を作った崩れ（値） | ${FORMS.map((f) => f.name).join(' | ')} |`)
  say(`|---|${FORMS.map(() => '---').join('|')}|`)
  for (const f of forms) {
    const b = best(f.key, 'L2', 'a', () => true)
    if (!b) continue
    const cells = FORMS.map((g) => {
      let h = 0
      let n = 0
      for (const train of [0, 1]) {
        const pickF = (k: string, half: number) => samples.filter((x) => x.form === k && x.level === 'L2' && x.subj % 2 === half && Number.isFinite(x.rel[b.m]))
        const trF = pickF(f.key, train)
        const trN = pickF('normal', train)
        if (!trF.length || !trN.length) continue
        const dir = Math.sign(med(trF.map((x) => x.rel[b.m]))) || 1
        const line = Math.max(...trN.map((x) => dir * x.rel[b.m]))
        for (const x of pickF(g.key, 1 - train)) {
          n++
          if (dir * x.rel[b.m] > line) h++
        }
      }
      return pct(n ? h / n : NaN)
    })
    say(`| ${f.name}（${short(b.m)}） | ${cells.join(' | ')} |`)
  }
  say()

  // ---- 速さごと ----
  say('## 速さごと（(a)、ふつうに締めたベルト L2。当たりがいちばん高い値）')
  say()
  say(`| 走り方 | 値 | ${SPEEDS.map((s) => `秒速${Number(s) / 10}m：当たり／外れた声（人数）`).join(' | ')} |`)
  say(`|---|---|${SPEEDS.map(() => '---').join('|')}|`)
  for (const f of forms) {
    const b = best(f.key, 'L2', 'a', () => true)
    if (!b) continue
    // 速さごとの当たり：線は全部の速さで作ったもの（同じ人の変化は速さに依らない見込み）を、速さごとに数え直す
    const cells = SPEEDS.map((sp) => {
      const sub = samples.filter((s) => s.speed === sp)
      const j = crossJudge(sub, f.key, 'L2', b.m, 'a')
      return `${pct(j.hit)}／${pct(j.fa)}（${new Set(sel(f.key, 'L2', sp).map((s) => s.id)).size}）`
    })
    say(`| ${f.name} | ${short(b.m)} | ${cells.join(' | ')} |`)
  }
  say()
  say('速さごとの欄は、その速さの人だけで線を作り直して確かめた（作る組・確かめる組とも、その速さの人の半分ずつ）。人数が少ないと線があらくなる。')
  say()

  // ---- ピッチ ----
  say('## ピッチで見分けていないかの確かめ')
  say()
  say('崩れは 1歩の時間を元のままにして作った。アプリのピッチの、同じ人のふつうからの変化（L0、真ん中／絶対値のいちばん大きい）：' +
    forms.map((f) => {
      const xs = sel(f.key, 'L0').map((s) => s.rel.cadence * 100)
      return `${f.name} ${sg(med(xs), 2)}%／${fx(Math.max(...xs.map(Math.abs)), 2)}%`
    }).join('、') + '。ピッチの声の線（5%）よりずっと小さく、見分けにピッチは効いていない')
  say()

  // ---- 循環と限界 ----
  say('## 循環（何を根拠にしてよいか）')
  say()
  for (const m of METRICS) say(`- ${m.name}：${m.note}`)
  say('- まとめ：作るときに決めた量（接地の時間・割合と、それに合わせた力の大きさ、弾むの重心の振れ幅）とほぼ同じアプリの値が分かれるのは当然で、根拠にしない。根拠にするのは、アプリの値が雑音（場所のずれ・ポーチの揺れ・人どうしのばらつき）を越えて動いたか、だけ。' +
    'ブレーキが分かれても、③ の近似（床反力が脚に沿う）どおりに出ただけで、確かめた事実ではない')
  say()
  say('## 限界（この実験で分からないこと）')
  say()
  say('- 崩れは論文の数（と本人の記録）から作った動きで、本物ではない。とくに深い腰落ち（0.1 倍）・大きく弾む（1.35 倍）・足を前に 少し（0.075）は仮の値')
  say('- 骨盤の向きと上体は、崩れでも元のまま。本物の腰落ちでは、上体の前傾・骨盤の前後の傾きも変わるはず。ジャイロ（骨盤の回り）でしか分からないもの（骨盤の傾きの変わり）は、ここでは試せていない')
  say('- 骨盤と重心の相対の動きは元のまま、とみなした（③）。床反力の形は元の形の伸び縮みだけ')
  say('- 皮膚の動きは MakeHuman の重みしだい（②）。ポーチの揺れは wobble.ts のばねの形（phone-wobble.sim.ts）で、本物のポーチの動きではない')
  say('- 研究データは1本 30秒なので、基準も比べる走りも約12秒ずつ。アプリの決まり（WAIST_SIT の基準は走って2分から1分、続けて10秒）より短い。1日の中の疲れは入っていない')
  say('- 速さの変わりは、研究データの3つの速さ（秒速 2.5・3.5・4.5m。1 m/s ずつ）の別々の走りで見た。±5%・±10% は、となりの速さとのあいだを直線でなぞった見積もりで、本当にそのあいだで値がまっすぐ変わるかは確かめていない。' +
    '速さを変えた途中（加速・減速の数秒）の動きも入っていない')
  say('- ゆるいポーチ（L3）の当たりは、揺れのモデル（乱数のない決まった応答）の作り物の見込みが高いので、根拠にしない（上の「ゆるいポーチ」の節）')
  say('- トレッドミルの走りだけ。外の道・坂は入っていない')
  say()
  say('**くり返し：ここの崩れは、論文の数から作った崩れで、本物ではない。本人の /lab/ の記録で答え合わせする。**')
  say()
  writeFileSync(OUT, lines.join('\n'))
}, 8 * 3600_000)
