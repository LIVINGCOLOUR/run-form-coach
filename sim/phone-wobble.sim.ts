// 仮想実験（腰スマホ・ベルトやポーチの中でスマホが揺れるとき。src/modes/phone/signal.ts の estimate・sink.ts の hipSink・mount.ts・analyzer.ts・fatigue.ts）
//   sim/phone.sim.ts は、骨盤にかたく付いたスマホ（向き ±20°・位置 数 cm のずれ）しか見ていない。実際のウエストポーチ・ランニングベルトでは、
//   スマホは骨盤に対して上下に弾み、ときどき横にゆれたり回ったりし、何分もかけて少しずつ傾き、ときどき急にずれる。
//   ここでは、研究データ（RBDS：Fukuchi 2017、トレッドミル、秒速 2.5・3.5・4.5m）の骨盤の動き（sim/phone-data.ts）に、
//   スマホの骨盤に対する動きを、ばね・ダンパーの力学で足して（sim/wobble.ts）、アプリのコードそのものに通す。
//   ① 作り方の確かめ：ばねの伝わり方を式と比べる・かたく付いた形が sim/phone-data.ts の virtualPhone と同じ値になるか・とてもかたいばねが、かたく付いた形に近づくか
//   ② ゆるさの段（ぴったりのベルト → とてもゆるいポーチ）：同じ走りで、値がかたく付いた形からどれだけ変わるか、声の線を越えるか、正解（床反力・印）からどれだけずれるか
//   ③ 1つずつ変える：ばねのやわらかさ・回り・あそび・腕の長さのどれが効くか
//   ④ 付け方の確認（mount.ts）の手がかり：細かい回転（gyroHf）・水平な軸まわりの回転・平均の加速度が、ゆるさでどう動くか。実機（しっかり付けた iPhone）と並べる
//   ⑤ 長い走り（15分）：走りの途中でゆるむ・少しずつ傾く・急にずれる。見る役（PhoneAnalyzer）を丸ごと通して、声が出たはずの秒・上向きの傾きで止めた秒・付け方の確認・疲れの見分けを見る
//   ⑥ まとめ・実機で確かめること・限界
// ばねの数（固有の周波数・減衰・あそび）は、ポーチ・ベルトでのスマホについて測った研究が見つからなかったので、肌に付けたセンサーの研究の値を
//   手がかりにして、ぴったりのベルトからとてもゆるいポーチまで段をつけて振る（下の LADDER の説明）
// 動かし方：RBDS_DIR=… [RFC_RUNS_DIR=…] npx vitest run --config sim/vitest.config.ts sim/phone-wobble.sim.ts（結果は sim/result-phone-wobble.md。約17分）
//   試しに少ない人数で流す：PHONE_WOBBLE_MAX=3（②〜④の人数）、PHONE_WOBBLE_LONG=3（⑤の人数。既定は全員）。結果の置き場所は SIM_OUT で変えられる
import { expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { apply, deviceToBody, heightOf, loadForces, loadPelvisRun, motionOf, smoothRun, stepTruths, virtualPhone, type Mat, type PhoneOpts, type Place, type StepTruth } from './phone-data'
import { blend, sineTrack, tile, trackOf, transmissibility, wobblePhone, type Mount, type Plan, type Track } from './wobble'
import { RUNNING } from '../src/core/params'
import type { SecondContext } from '../src/core/engine'
import { PhoneAnalyzer, dutyOf, type PhoneItem, type PhoneSample } from '../src/modes/phone/analyzer'
import { fatigueOf } from '../src/modes/phone/fatigue'
import { mountFeatures, mountVerdict, type MountFeatures } from '../src/modes/phone/mount'
import { FATIGUE, MOUNT, PHONE, PHONE_LIMITS } from '../src/modes/phone/params'
import { estimate, isRunning, type Estimate, type PhoneMeasure } from '../src/modes/phone/signal'
import { hipSink, type SinkEst } from '../src/modes/phone/sink'
import { G } from '../src/modes/phone/simulate'
import { currentPhoneLog } from '../src/modes/phone/axes'

const RBDS = process.env.RBDS_DIR
const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const OUT = process.env.SIM_OUT ?? 'sim/result-phone-wobble.md'
const MAX = Number(process.env.PHONE_WOBBLE_MAX ?? 0)
const LONG = Number(process.env.PHONE_WOBBLE_LONG ?? 0)

// ---- sim/phone.sim.ts と同じ決めごと（そちらはテストのファイルなので読み込まず、同じ値をここにも書く） ----
const CUT = 15 // 微分の前の低域のフィルタ（Hz）。理由は sim/phone.sim.ts の CUT
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 } // 実機なみの雑音。理由は sim/phone.sim.ts の NOISE
const BASE = deviceToBody([90, 0, -90]) // 縦向き・画面を後ろに（スマホの x＝右・y＝上・z＝後ろ）
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } } // スマホの点：腰の後ろの真ん中（左右の PSIS の真ん中）
const SPEEDS = ['25', '35', '45']
const speedName = (sp: string) => `秒速${Number(sp) / 10}m`

// ---- ゆるさの段 ----
// スマホの点はどの段でも腰の後ろの真ん中（BACK）。支点（ベルト・ポーチがスマホを支えるところ）は、その上 lever のところにあり、
// スマホはそこからぶら下がる形（腕が下向き）。体の座標の x 前（背中に押しつける向き）・y 左（ベルトに沿う向き）・z 上（ずり上がる・下がる向き）
// 数の手がかり（結果の「ばねの数の手がかり」にも出す）。ポーチ・ベルトの中のスマホ（150〜200g）を測った研究は見つからず、どれも推し量り：
//   ・腰（L4）のゴムのベルトに付けた 20g の加速度計を、2cm 引き下げて放したときの揺れ：固有の周波数 10.7〜22.8Hz、減衰の割合 0.18〜0.30
//     （Smith, Baker & Foster 2017、ISB の学会の要旨1ページ、6人、立った姿勢）
//   ・腰の皮膚に付けたセンサーの減衰 0.20〜0.38（Kitazaki & Griffin 1995、25g）・0.45（Smeathers 1989、2.5g）、腰の皮膚の固有の周波数は約 10Hz
//     （どちらも Smith 2017・ほかの論文が引いた値で、元の論文の本文では確かめていない）
//   ・肌に付けたセンサーは重いほど固有の周波数が低い（Forner-Cordero 2008、要旨。値は本文が読めず確かめていない）。ばねが同じなら f は √(1/重さ) で
//     下がるので、20g → 170g（約8倍）では約 1/3（4〜8Hz）になる見込み（こちらの推し量り。締めつけでばねが強くなれば上がる）
//   ・ベルトのクリップで腰の後ろに付けた市販のセンサー（RunScribe）は、骨盤の前後の傾きの角速度の山を、印の 2.9倍（時速10km：367 対 126°/s）・
//     2.3倍（時速15km：388 対 167°/s）に出した（Ruiz-Malagón 2023、Sensors 23:2604、本文）。クリップのゆれのせいかは、著者の見立て
//   ・実機：しっかり付けた iPhone（2026-11-09、ウエストポーチ、時速9km）の上下の加速度・角速度には、8〜30Hz に目立つ山がない（④で並べる）
//   ・2026-10-19 の Huawei（腰）では、スマホの上向きが 5〜15° 傾いていた間、上下動が 4.6〜6.5cm、落ち着いた後 6.5〜7.5cm（params.ts の PHONE.upShiftDeg）
//   ここから：ぴったりのベルト ＝ Smith 2017 の上の端（22〜25Hz・0.3）、ふつうのベルト ＝ その真ん中（15〜17Hz・0.25）、ややゆるいポーチ ＝ 下の端・腰の皮膚
//   （10〜12Hz・0.2）、ゆるいポーチ・とてもゆるいポーチ ＝ スマホの重さで下がった見込みの 4〜8Hz（減衰も小さめ）。回りのばね・あそび・腕の長さは、
//   測った研究がないので、ずれのばねより少しやわらかく置いて段をつけた（③で1つずつ振る）
// 回転半径 rg 4.5cm：長さ 15cm のスマホを細い板とみたとき（15 ÷ √12 ≈ 4.3cm）
const MM = 0.001
const DEG = Math.PI / 180
interface Level {
  key: string
  name: string
  m: Mount
}
const mk = (fT: V3, zT: number, gapMm: V3, fR: V3, zR: number, gapDeg: number, leverCm: number): Mount => ({
  fT, zT: [zT, zT, zT], gapT: [gapMm[0] * MM, gapMm[1] * MM, gapMm[2] * MM], fR, zR: [zR, zR, zR], gapR: [gapDeg * DEG, gapDeg * DEG, gapDeg * DEG], lever: [0, 0, -leverCm / 100], rg: 0.045,
})
const LADDER: Level[] = [
  { key: 'tight', name: 'ぴったり締めたベルト', m: mk([25, 25, 22], 0.3, [0, 0, 0], [20, 20, 20], 0.3, 0, 1) },
  { key: 'snug', name: 'ふつうに締めたベルト', m: mk([17, 17, 15], 0.25, [0, 0, 0], [12, 12, 12], 0.25, 0, 2) },
  { key: 'pouch', name: 'ややゆるいポーチ', m: mk([12, 12, 10], 0.2, [0.5, 0.5, 1], [8, 8, 8], 0.2, 0.5, 3) },
  { key: 'loose', name: 'ゆるいポーチ', m: mk([8, 8, 7], 0.15, [1.5, 1, 3], [6, 6, 6], 0.15, 2, 4) },
  { key: 'floppy', name: 'とてもゆるいポーチ（中で跳ねる）', m: mk([6, 6, 5], 0.12, [3, 2, 6], [4, 4, 4], 0.12, 4, 5) },
]
const lv = (k: string) => LADDER.find((l) => l.key === k)!.m
// ③ 1つずつ変える：ふつうに締めたベルトから、1つだけ「ゆるいポーチ」の値にする
const SNUG = lv('snug')
const LOOSE = lv('loose')
const SINGLE: Level[] = [
  { key: 'softT', name: 'ずれのばねだけゆるい（あそびなし）', m: { ...SNUG, fT: LOOSE.fT, zT: LOOSE.zT } },
  { key: 'softR', name: '回りのばねだけゆるい（あそびなし）', m: { ...SNUG, fR: LOOSE.fR, zR: LOOSE.zR } },
  { key: 'gapT', name: 'ずれのあそびだけ（上下 3mm）', m: { ...SNUG, gapT: LOOSE.gapT } },
  { key: 'gapR', name: '回りのあそびだけ（2°）', m: { ...SNUG, gapR: LOOSE.gapR } },
  { key: 'lever', name: '腕だけ長い（4cm）', m: { ...SNUG, lever: LOOSE.lever } },
  { key: 'vert', name: '上下だけとてもやわらか（5Hz・あそび 6mm）', m: { ...SNUG, fT: [SNUG.fT[0], SNUG.fT[1], 5], gapT: [0, 0, 6 * MM] } },
  { key: 'pitch', name: '前後の傾きだけとてもやわらか（3Hz・あそび 4°）', m: { ...SNUG, fR: [SNUG.fR[0], 3, SNUG.fR[2]], gapR: [0, 4 * DEG, 0] } },
]

// ---- 小さな道具 ----
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
const sd = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
const rms = (a: number[]) => Math.sqrt(mean(a.map((x) => x * x)))
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))] : NaN
}
const med = (a: number[]) => q(a, 0.5)
const corr = (x: number[], y: number[]) => {
  const mx = mean(x)
  const my = mean(y)
  let s = 0
  let sx = 0
  let sy = 0
  for (let i = 0; i < x.length; i++) {
    s += (x[i] - mx) * (y[i] - my)
    sx += (x[i] - mx) ** 2
    sy += (y[i] - my) ** 2
  }
  return s / Math.sqrt(sx * sy)
}
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const sg = (x: number, d: number) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(d) : '-')
const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)
const unit3 = (v: V3): V3 => {
  const n = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / n, v[1] / n, v[2] / n]
}

// ---- アプリに通す（直近 PHONE.window 秒の値を1秒ごとに。sim/phone.sim.ts の windowsOf と同じ） ----
interface WinTruth {
  cadence: number
  eff: number
  effDuty: number
  bounce: number
  brake: number
  sink: number
}
interface Win {
  end: number
  e: Estimate | null
  s: SinkEst | null
  mf: MountFeatures | null
  verdict: 'ok' | 'notWaist' | 'loose' | null
  tr: WinTruth | null
  minG: number
  peakG: number
  tiltRate: number // 前後の傾き（体の y 軸まわり）の角速度の、窓の中のいちばん大きい値（°/s。付け方 BASE で体の座標に直す。仮想だけ）
  oblRate: number // 左右の傾き（体の x 軸まわり）の同じもの
}
function truthIn(steps: StepTruth[], t0: number, t1: number): WinTruth | null {
  const s = steps.filter((x) => x.on >= t0 && x.next <= t1)
  if (s.length < 3 || s.some((x) => x.step < 0.2 || x.step > 0.6)) return null
  return {
    cadence: 60 / mean(s.map((x) => x.step)),
    eff: mean(s.map((x) => x.eff)) * 1000,
    effDuty: mean(s.map((x) => x.eff / x.step)),
    bounce: mean(s.map((x) => x.bounce)),
    brake: mean(s.map((x) => x.brake)),
    sink: med(s.map((x) => x.sink)),
  }
}
function windowsOf(ms: PhoneMeasure[], steps: StepTruth[] | null): Win[] {
  const out: Win[] = []
  let a = 0
  let b = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a].t > PHONE.window) a++
    const buf = ms.slice(a, b)
    const est = estimate(buf)
    const e = isRunning(est, RUNNING.runSpm) ? est : null
    const mf = mountFeatures(buf, e ? e.cadence / 60 : undefined)
    let minG = NaN
    let peakG = NaN
    if (e) {
      const vert = buf.map((m) => m.ax * e.up[0] + m.ay * e.up[1] + m.az * e.up[2])
      peakG = Math.max(...vert) / G
      minG = Math.min(...vert) / G
    }
    let tiltRate = NaN
    let oblRate = NaN
    if (buf[0].gx !== undefined) {
      const body = buf.map((m) => apply(BASE, [m.gx!, m.gy!, m.gz!]))
      tiltRate = Math.max(...body.map((b) => Math.abs(b[1]))) / DEG
      oblRate = Math.max(...body.map((b) => Math.abs(b[0]))) / DEG
    }
    out.push({ end, e, s: e ? hipSink(buf) : null, mf, verdict: mf ? mountVerdict(mf) : null, tr: steps ? truthIn(steps, end - PHONE.window, end) : null, minG, peakG, tiltRate, oblRate })
  }
  return out
}

// 比べる項目
interface Item {
  key: string
  name: string
  unit: string
  pct: boolean // 変化を割合で見るか
  d: number
  est: (w: Win) => number | null
  tru: ((t: WinTruth) => number) | null
  line: number | null // 声の線（アプリの仮の線。割合の項目は %、ブレーキは m/s）
  lineName: string
}
const ITEMS: Item[] = [
  { key: 'cadence', name: 'ピッチ', unit: '歩/分', pct: true, d: 1, est: (w) => w.e?.cadence ?? null, tru: (t) => t.cadence, line: -PHONE_LIMITS.cadence.cue, lineName: `−${PHONE_LIMITS.cadence.cue}%（声にしている）` },
  { key: 'eff', name: '有効接地時間', unit: 'ms', pct: true, d: 0, est: (w) => w.e?.contactMs ?? null, tru: (t) => t.eff, line: null, lineName: '（接地の割合で見る）' },
  { key: 'duty', name: '接地の割合', unit: '', pct: true, d: 3, est: (w) => (w.e ? dutyOf(w.e) : null), tru: (t) => t.effDuty, line: PHONE_LIMITS.contact.cue, lineName: `+${PHONE_LIMITS.contact.cue}%（記録だけ）` },
  { key: 'bounce', name: '上下動', unit: 'cm', pct: true, d: 2, est: (w) => w.e?.bounceCm ?? null, tru: (t) => t.bounce, line: PHONE_LIMITS.bounce.cue, lineName: `+${PHONE_LIMITS.bounce.cue}%（記録だけ）` },
  { key: 'braking', name: 'ブレーキ', unit: 'm/s', pct: false, d: 3, est: (w) => w.e?.brakingMs ?? null, tru: (t) => t.brake, line: PHONE_LIMITS.braking.cue, lineName: `+${PHONE_LIMITS.braking.cue} m/s（記録だけ）` },
  { key: 'sink', name: '腰の沈み込み', unit: 'cm', pct: true, d: 2, est: (w) => w.s?.sinkCm ?? null, tru: (t) => t.sink, line: null, lineName: '（線なし・記録だけ）' },
]

// 1本のまとめ：項目ごとに、測れた秒の平均（est）と、正解もある秒の「測った − 正解」の平均（err）。付け方の手がかりの真ん中
interface Agg {
  est: Record<string, number>
  err: Record<string, number>
  hf: number[] // 窓ごとの細かい回転（rad/s）
  swing: number[] // 窓ごとの水平な軸まわりの回転（rad/s）
  gravity: number[]
  loose: number // 窓のうち、ゆるいの見立ての割合
  notWaist: number // 腰以外の見立ての割合
  reg: number
  apReg: number
  minG: number
  peakG: number
  tiltRate: number // 窓ごとの値の真ん中（°/s）
  oblRate: number
  up: V3 | null // 上向き（スマホの座標、窓の平均）
  lost: number // 走っていると見なかった窓の割合
}
function agg(wins: Win[]): Agg {
  const est: Record<string, number> = {}
  const err: Record<string, number> = {}
  for (const it of ITEMS) {
    const xs = wins.map(it.est).filter((x): x is number => x !== null && Number.isFinite(x))
    est[it.key] = mean(xs)
    const ps = wins.filter((w) => w.tr && it.est(w) !== null && Number.isFinite(it.est(w)!)).map((w) => it.est(w)! - it.tru!(w.tr!))
    err[it.key] = mean(ps)
  }
  const mfs = wins.map((w) => w.mf).filter((x): x is MountFeatures => !!x)
  const es = wins.map((w) => w.e).filter((e): e is Estimate => !!e)
  const vs = wins.map((w) => w.verdict).filter((v) => v !== null)
  const ups = es.map((e) => e.up)
  return {
    est, err,
    hf: mfs.map((x) => x.gyroHf ?? NaN),
    swing: mfs.map((x) => x.gyroSwing ?? NaN),
    gravity: mfs.map((x) => x.gravity),
    loose: vs.filter((v) => v === 'loose').length / Math.max(1, vs.length),
    notWaist: vs.filter((v) => v === 'notWaist').length / Math.max(1, vs.length),
    reg: med(es.map((e) => e.regularity)), apReg: med(es.map((e) => e.apRegularity)),
    minG: med(wins.map((w) => w.minG)), peakG: med(wins.map((w) => w.peakG)),
    tiltRate: med(wins.map((w) => w.tiltRate)), oblRate: med(wins.map((w) => w.oblRate)),
    up: ups.length ? unit3([mean(ups.map((u) => u[0])), mean(ups.map((u) => u[1])), mean(ups.map((u) => u[2]))]) : null,
    lost: wins.filter((w) => !w.e).length / Math.max(1, wins.length),
  }
}
const change = (it: Item, x: number, base: number) => (it.pct ? (x / base - 1) * 100 : x - base)

// ---- ① 作り方の確かめ ----
function checkPart(tr0: Track | null) {
  say('## ① 作り方の確かめ')
  say()
  say('### ばねの伝わり方（上下にだけ揺れる台に、固有の周波数 10Hz・減衰 0.2 のばねで付けたスマホ）')
  say()
  say('台の加速度に対するスマホの加速度の振れ幅の比。式は、台の上のばねの重さの伝わり方 √((1+(2ζr)²)/((1−r²)²+(2ζr)²))、r ＝ 揺れの周波数 ÷ 固有の周波数。')
  say()
  say('| 揺れの周波数 | 仮想 | 式 |')
  say('|---|---|---|')
  const m: Mount = { fT: [10, 10, 10], zT: [0.2, 0.2, 0.2], gapT: [0, 0, 0], fR: [10, 10, 10], zR: [0.2, 0.2, 0.2], gapR: [0, 0, 0], lever: [0, 0, 0], rg: 0.045 }
  const I: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const errs: number[] = []
  for (const f of [2, 5, 8, 10, 12, 20]) {
    const tr = sineTrack(f, 5, 12, 600)
    const v = wobblePhone(tr, { mount: m }, I, { from: 6, to: 11 - 1 / 60 })
    // その周波数の波の振れ幅（5秒ちょうど、整数の周期の中で、sin・cos に当てはめる）
    const re = v.ms.reduce((a, x) => a + (x.az - G) * Math.cos(2 * Math.PI * f * x.t), 0)
    const im = v.ms.reduce((a, x) => a + (x.az - G) * Math.sin(2 * Math.PI * f * x.t), 0)
    const amp = (2 * Math.hypot(re, im)) / v.ms.length
    const th = transmissibility(f / 10, 0.2)
    errs.push(Math.abs(amp / 5 / th - 1))
    say(`| ${f}Hz | ${fx(amp / 5, 3)} | ${fx(th, 3)} |`)
  }
  say()
  say(`式とのずれは最大 ${fx(Math.max(...errs) * 100, 1)}%。`)
  say()
  expect(Math.max(...errs)).toBeLessThan(0.03)
  if (!tr0) return
  say('### かたく付いた形を、sim/phone-data.ts の virtualPhone と比べる（1人・秒速2.5m・雑音なし）')
  say()
  const a = tr0 as Track & { sm: Parameters<typeof virtualPhone>[0] }
  const w = wobblePhone(a, { mount: { ...SNUG, lever: [0, 0, 0] } }, BASE, { rigid: true })
  const v = virtualPhone(a.sm, BACK, BASE)
  const n = Math.min(w.ms.length, v.ms.length)
  const keys = ['ax', 'ay', 'az', 'gx', 'gy', 'gz'] as const
  const cs = keys.map((k) => corr(w.ms.slice(0, n).map((x) => x[k]!), v.ms.slice(0, n).map((x) => x[k]!)))
  const dA = rms(w.ms.slice(0, n).flatMap((x, i) => [x.ax - v.ms[i].ax, x.ay - v.ms[i].ay, x.az - v.ms[i].az]))
  const dG = rms(w.ms.slice(0, n).flatMap((x, i) => [x.gx! - v.ms[i].gx!, x.gy! - v.ms[i].gy!, x.gz! - v.ms[i].gz!]))
  say(`加速度 x・y・z の相関 ${cs.slice(0, 3).map((c) => fx(c, 4)).join('・')}、差の二乗平均 ${fx(dA, 3)} m/s²。角速度の相関 ${cs.slice(3).map((c) => fx(c, 4)).join('・')}、差 ${fx(dG, 4)} rad/s。` +
    'こちらは加速度を「支点の加速度 ＋ 回転のぶん」で出し、virtualPhone は点の位置を2回微分するので、少しだけちがう。')
  say()
  expect(Math.min(...cs)).toBeGreaterThan(0.999)
  // とてもかたいばね（100Hz・減衰 0.7、あそびなし、腕 2cm）は、かたく付いた形（同じ点）に近づくはず
  const stiff: Mount = { fT: [100, 100, 100], zT: [0.7, 0.7, 0.7], gapT: [0, 0, 0], fR: [100, 100, 100], zR: [0.7, 0.7, 0.7], gapR: [0, 0, 0], lever: [0, 0, -0.02], rg: 0.045 }
  const sp = { ...a, ...trackOf(a.sm, { ...BACK, off: [0, 0, 0.02] }) }
  const ws = wobblePhone(sp, { mount: stiff }, BASE, {})
  const wr = wobblePhone(sp, { mount: stiff }, BASE, { rigid: true })
  const dS = rms(ws.ms.slice(150).flatMap((x, i) => [x.ax - wr.ms[i + 150].ax, x.ay - wr.ms[i + 150].ay, x.az - wr.ms[i + 150].az]))
  const sz = rms(wr.ms.slice(150).map((x) => Math.hypot(x.ax, x.ay, x.az) - G))
  say(`とてもかたいばね（100Hz・減衰 0.7、腕 2cm）と、同じ点にかたく付けた形の加速度の差：二乗平均 ${fx(dS, 3)} m/s²（加速度の揺れそのものは ${fx(sz, 2)} m/s²）。`)
  say()
  expect(dS / sz).toBeLessThan(0.05)
}

// ---- 実機の記録（しっかり付けた iPhone、ウエストポーチ、ベルト時速9km） ----
interface RealOut {
  name: string
  a: Agg
}
function realPart(): RealOut | null {
  if (!existsSync(RUNS)) return null
  const files = readdirSync(RUNS)
  for (const df of files.filter((f) => /^drill-\d{8}-\d{4}\.json$/.test(f)).sort().reverse()) {
    const drill = JSON.parse(readFileSync(join(RUNS, df), 'utf8')) as { sections?: { kind: string; kmh?: number; start: number; end: number }[] }
    const sec = (drill.sections ?? []).find((s) => s.kind === 'normal' && s.kmh === 9 && s.end - s.start >= 120000)
    if (!sec) continue
    for (const pf of files.filter((f) => f.startsWith(`rfc-phone-${df.slice(6, 14)}`) && f.endsWith('.json'))) {
      const file = JSON.parse(readFileSync(join(RUNS, pf), 'utf8')).log as { rows?: (number | null)[][]; columns?: string[]; device?: { userAgent?: string } } | undefined
      if (!file?.rows || !file.columns) continue
      // 生の値は、いまの決まり（src/modes/phone/axes.ts：端末の x・y・z 軸まわりの角速度、加速度は W3C の向き）にそろえて読む。
      // 印のない前の記録（2026-12-07 より前）は、ウェブの道で角速度の並びが違い、iOS のウェブは加速度の符号が逆（currentPhoneLog が直す）。
      // 下の表に出す値のうち、水平な軸まわりの回転（gyroSwing）とブレーキ（ジャイロで向きを直す）は、角速度の並びで値が変わる
      const log = currentPhoneLog({ ...file, rows: file.rows, columns: file.columns })
      const all = log.rows
      const ms = all
        .filter((r) => r[1]! >= sec.start + 60000 && r[1]! <= sec.end && r[5] !== null)
        .map((r): PhoneMeasure => ({ t: r[0]!, ax: r[2]!, ay: r[3]!, az: r[4]!, gx: r[5]!, gy: r[6]!, gz: r[7]! }))
      if (ms.length < 60 * 60) continue
      const wins = windowsOf(ms, null)
      return { name: `${pf.slice(10, 23)}（${/iPhone/.test(log.device?.userAgent ?? '') ? 'iPhone' : 'スマホ'}、ウエストポーチ、ベルト時速9km、最初のふつうの区間の始め60秒を除く ${wins.length} 個の窓）`, a: agg(wins) }
    }
  }
  return null
}

// ---- 研究データの1本 ----
interface Trial {
  id: string
  subj: number
  speed: string
  a: Record<string, Agg> // 段の key → まとめ（'rigid' がかたく付いた形）
  relD: Record<string, number> // 段ごとの、骨盤に対するずれの大きさ（mm、二乗平均。上下）
  relT: Record<string, number> // まわりの大きさ（°、二乗平均。3つの軸を合わせたもの）
}

// ---- ⑤ 長い走り ----
interface Scenario {
  key: string
  name: string
  plan: Plan
}
const SEC = 900 // 15分（基準の 30秒〜3分 と、置き換えの 5〜12分 を通り、12分より後も見る）
const ramp = (t: number, t0: number, t1: number) => Math.max(0, Math.min(1, (t - t0) / (t1 - t0)))
const SCENARIOS: Scenario[] = [
  { key: 'tight', name: 'ぴったり締めたベルトのまま', plan: { mount: lv('tight') } },
  { key: 'snug', name: 'ふつうに締めたベルトのまま', plan: { mount: SNUG } },
  { key: 'loose', name: 'ゆるいポーチのまま', plan: { mount: LOOSE } },
  { key: 'floppy', name: 'とてもゆるいポーチのまま', plan: { mount: lv('floppy') } },
  { key: 'loosen', name: 'だんだんゆるむ（4〜10分で、ぴったり → ゆるいポーチ）', plan: { mount: (t) => blend(lv('tight'), LOOSE, ramp(t, 240, 600)) } },
  {
    key: 'tilt', name: '少しずつ傾く（ふつうのベルト、3〜12分で前後に 12°・1.5cm ずり落ちる）',
    plan: { mount: SNUG, eqR: (t) => [0, 12 * DEG * ramp(t, 180, 720), 0], eqT: (t) => [0, 0, -0.015 * ramp(t, 180, 720)] },
  },
  {
    key: 'slip', name: '急にずれる（ふつうのベルト。6分で前後 8°・左右 3°・1cm 下へ、そのあとゆるいポーチに。11分でさらに前後 6°）',
    plan: {
      mount: (t) => blend(SNUG, LOOSE, ramp(t, 360, 362)),
      eqR: (t) => [3 * DEG * ramp(t, 360, 360.15), (8 * ramp(t, 360, 360.15) + 6 * ramp(t, 660, 660.15)) * DEG, 0],
      eqT: (t) => [0, 0, -0.01 * ramp(t, 360, 360.15)],
    },
  },
  {
    key: 'looseTilt', name: 'ゆるいポーチで少しずつ傾く（3〜12分で前後に 10°・2cm ずり落ちる）',
    plan: { mount: LOOSE, eqR: (t) => [0, 10 * DEG * ramp(t, 180, 720), 0], eqT: (t) => [0, 0, -0.02 * ramp(t, 180, 720)] },
  },
]
interface LongOut {
  subj: number
  rigid: boolean
  key: string
  judged: number // 基準ができた後の秒のうち、上下動・接地を判定した秒
  after: number // 基準ができた後の秒
  upSkip: number // 上向きの傾きで判定しなかった秒
  upMax: number
  over: Record<'cadence' | 'contact' | 'bounce' | 'braking', number> // 線を越えた秒（values を線と比べて）
  maxV: Record<'cadence' | 'contact' | 'bounce' | 'braking', number> // values のいちばん大きい値
  firstOver: Record<'contact' | 'bounce' | 'braking', number | null>
  looseAt: number | null
  issue: string | null
  issueAt: number | null
  hfMed: number
  fatMax: number
  onset: number | null
}
const CTX: SecondContext<PhoneItem> = { quiet: false, active: [], score: () => null, since: () => 1e9, full: () => false }
function runLong(ms: PhoneMeasure[]): Omit<LongOut, 'subj' | 'rigid' | 'key'> {
  const an = new PhoneAnalyzer()
  const samples: PhoneSample[] = []
  const o = { judged: 0, after: 0, upSkip: 0, upMax: 0, over: { cadence: 0, contact: 0, bounce: 0, braking: 0 }, maxV: { cadence: -Infinity, contact: -Infinity, bounce: -Infinity, braking: -Infinity }, firstOver: { contact: null as number | null, bounce: null as number | null, braking: null as number | null } }
  const hfs: number[] = []
  let i = 0
  for (let t = 1; t <= SEC; t++) {
    const bucket: PhoneMeasure[] = []
    while (i < ms.length && ms[i].t <= t) {
      an.feed(ms[i])
      bucket.push(ms[i])
      i++
    }
    const r = an.second(bucket, t, CTX)
    if (!r) continue
    samples.push(r.sample)
    const hf = an.lastSecond?.mount?.gyroHf
    if (hf !== undefined) hfs.push(hf)
    if (!an.ref) continue
    o.after++
    if (an.upShift !== null) {
      o.upMax = Math.max(o.upMax, an.upShift)
      if (an.upShift > PHONE.upShiftDeg) o.upSkip++
    }
    const v = r.values
    if (v.bounce !== undefined) o.judged++
    const lim = { cadence: PHONE_LIMITS.cadence.cue, contact: PHONE_LIMITS.contact.cue, bounce: PHONE_LIMITS.bounce.cue, braking: PHONE_LIMITS.braking.cue }
    for (const k of ['cadence', 'contact', 'bounce', 'braking'] as const) {
      const x = v[k]
      if (x === undefined) continue
      o.maxV[k] = Math.max(o.maxV[k], x)
      if (x >= lim[k]) {
        o.over[k]++
        if (k !== 'cadence' && o.firstOver[k] === null) o.firstOver[k] = t
      }
    }
  }
  const fat = fatigueOf(samples)
  return {
    ...o, looseAt: an.mount.looseAt, issue: an.mount.issue, issueAt: an.mount.issueAt, hfMed: med(hfs),
    fatMax: fat ? Math.max(-Infinity, ...fat.blocks.map((b) => b.score ?? -Infinity)) : NaN, onset: fat?.onsetSec ?? null,
  }
}

it('ベルト・ポーチの中で揺れる腰スマホを、研究データで確かめる', () => {
  say('# 腰スマホがベルト・ポーチの中で揺れるとき（仮想実験 sim/phone-wobble.sim.ts）')
  say()
  say('研究データ（RBDS：Fukuchi 2017、トレッドミル）の骨盤の印から作った骨盤の動き（sim/phone-data.ts）に、スマホが骨盤に対して動くぶんを、ばね・ダンパーの力学で足して（sim/wobble.ts）、アプリのコードそのもの（signal.ts の estimate、sink.ts の hipSink、mount.ts、analyzer.ts の PhoneAnalyzer、fatigue.ts）に通した。かたく付いた形（sim/phone.sim.ts と同じ）と比べて、ゆるさで値がどれだけ変わるか、声の線を越えるかを見る。ばねの数は研究で測られていないので段をつけて振った。')
  say()
  const head = lines.length // まとめをここに入れる

  // 研究データの読み込み
  let ids: string[] = []
  if (RBDS) {
    const have = (id: string, sp: string) => existsSync(join(RBDS, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS, `${id}runT${sp}forces.txt`))
    const all = [...new Set(readdirSync(RBDS).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
    const ff = (id: string, sp: string) => readFileSync(join(RBDS, `${id}runT${sp}forces.txt`))
    ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
  }
  const load = (id: string, sp: string) => {
    const run = loadPelvisRun(RBDS!, id, sp)
    const F = loadForces(RBDS!, id, sp)
    const sm = smoothRun(run, CUT)
    return { run, F, sm }
  }
  let probe: (Track & { sm: ReturnType<typeof smoothRun> }) | null = null
  if (ids.length) {
    const { sm } = load(ids[0], '25')
    probe = { ...trackOf(sm, BACK), sm }
  }
  checkPart(probe)
  if (!ids.length) {
    say('（RBDS_DIR がないので ②〜⑤ は飛ばした）')
    writeFileSync(OUT, lines.join('\n') + '\n')
    return
  }

  // ---- ②③④：30秒の1本ずつ ----
  const shortIds = MAX > 0 ? ids.slice(0, MAX) : ids
  const LEVELS = [...LADDER, ...SINGLE]
  const trials: Trial[] = []
  for (const id of shortIds)
    for (const sp of SPEEDS) {
      const subj = Number(id.slice(4))
      const seed = subj * 10 + SPEEDS.indexOf(sp) + 1
      const { run, F, sm } = load(id, sp)
      const steps = stepTruths(F, heightOf(run, BACK), run.fps, motionOf(sm, BACK))
      const t: Trial = { id, subj, speed: sp, a: {}, relD: {}, relT: {} }
      // かたく付いた形（腕なし。スマホの点は BACK）
      const base = trackOf(sm, BACK)
      t.a.rigid = agg(windowsOf(wobblePhone(base, { mount: { ...SNUG, lever: [0, 0, 0] } }, BASE, { ...NOISE, seed, rigid: true }).ms, steps))
      for (const l of LEVELS) {
        // 支点は、スマホの点の lever 上。スマホの点はどの段でも BACK
        const tr = trackOf(sm, { ...BACK, off: [-l.m.lever[0], -l.m.lever[1], -l.m.lever[2]] })
        const w = wobblePhone(tr, { mount: l.m }, BASE, { ...NOISE, seed })
        t.a[l.key] = agg(windowsOf(w.ms, steps))
        const rel = w.rel.filter((x) => x.t > 2)
        const d0 = mean(rel.map((x) => x.d[2]))
        t.relD[l.key] = rms(rel.map((x) => x.d[2] - d0)) * 1000
        const th0 = [0, 1, 2].map((k) => mean(rel.map((x) => x.th[k])))
        t.relT[l.key] = Math.sqrt(mean(rel.map((x) => (x.th[0] - th0[0]) ** 2 + (x.th[1] - th0[1]) ** 2 + (x.th[2] - th0[2]) ** 2))) / DEG
      }
      trials.push(t)
    }
  const real = realPart()

  // ② の表
  const levelTable = (levels: Level[]) => {
    say('| 付け方 | スマホのずれ（上下、mm）／回り（°） | ' + ITEMS.map((it) => `${it.name}（線 ${it.lineName}）`).join(' | ') + ' |')
    say('|---|---|' + ITEMS.map(() => '---').join('|') + '|')
    for (const l of levels) {
      const cells = ITEMS.map((it) => {
        const xs = trials.map((t) => change(it, t.a[l.key].est[it.key], t.a.rigid.est[it.key])).filter(Number.isFinite)
        const u = it.pct ? '%' : ''
        const dd = it.pct ? 1 : it.d
        const over = it.line === null ? '' : `、越えた ${trials.filter((t) => { const c = change(it, t.a[l.key].est[it.key], t.a.rigid.est[it.key]); return it.line! < 0 ? c <= it.line! : c >= it.line! }).length}/${trials.length}`
        return `${sg(med(xs), dd)}${u}（${sg(q(xs, 0.1), dd)}〜${sg(q(xs, 0.9), dd)}${over}）`
      })
      say(`| ${l.name} | ${fx(med(trials.map((t) => t.relD[l.key])), 1)} ／ ${fx(med(trials.map((t) => t.relT[l.key])), 1)} | ${cells.join(' | ')} |`)
    }
    say()
  }
  say('## ② ゆるさの段：同じ走りで、かたく付いた形からの変わり方')
  say()
  say(`${trials.length / 3} 人 × 3つの速さ（秒速 2.5・3.5・4.5m、各30秒）の ${trials.length} 本。どの段も、スマホの点は腰の後ろの真ん中（左右の PSIS の真ん中）で、付け方の向き・雑音・乱数は同じ。` +
    '値は「その段の1本の平均 ÷ かたく付いた形の同じ1本の平均 − 1」（ブレーキは差、m/s）の、本の真ん中（10〜90%）。「越えた」は、その変わり方がアプリの仮の線（走り始めの自分からの変化）を越えた本の数。' +
    '走りの初めからずっと同じゆるさなら、基準も同じゆるさで作るので声にはならない。ここでの変わり方は「走りの途中でゆるさが変わったら、どれだけ動くか」の大きさ（途中で変わる形は ⑤）。スマホのずれ・回りは、骨盤に対するスマホの動きの大きさ（二乗平均）。')
  say()
  say('段の数（体の座標の 前後・左右・上下。f：固有の周波数、ζ：減衰の割合、あそび：片側の幅、腕：支点からスマホの点まで）：')
  say()
  say('| 付け方 | ずれの f（Hz） | ずれの ζ | ずれのあそび（mm） | 回りの f（Hz） | 回りの ζ | 回りのあそび（°） | 腕（cm） |')
  say('|---|---|---|---|---|---|---|---|')
  for (const l of [...LADDER, ...SINGLE])
    say(`| ${l.name} | ${l.m.fT.join('・')} | ${l.m.zT[0]} | ${l.m.gapT.map((x) => fx(x / MM, 1)).join('・')} | ${l.m.fR.join('・')} | ${l.m.zR[0]} | ${l.m.gapR.map((x) => fx(x / DEG, 1)).join('・')} | ${fx(-l.m.lever[2] * 100, 0)} |`)
  say()
  levelTable(LADDER)
  // 速さごと（ゆるいポーチ）
  say('速さごと（ゆるいポーチ、かたく付いた形からの変わり方の真ん中）：')
  say()
  say('| 速さ | ' + ITEMS.map((it) => it.name).join(' | ') + ' |')
  say('|---|' + ITEMS.map(() => '---').join('|') + '|')
  for (const sp of SPEEDS) {
    const ts = trials.filter((t) => t.speed === sp)
    say(`| ${speedName(sp)} | ${ITEMS.map((it) => `${sg(med(ts.map((t) => change(it, t.a.loose.est[it.key], t.a.rigid.est[it.key]))), it.pct ? 1 : it.d)}${it.pct ? '%' : ''}`).join(' | ')} |`)
  }
  say()
  // 正解とのずれ
  say('正解（床反力・印。sim/phone-data.ts の決め方）からのかたより（測った − 正解、全部の本の平均。割合の項目は正解に対する %）：')
  say()
  say('| 付け方 | ' + ITEMS.map((it) => it.name).join(' | ') + ' |')
  say('|---|' + ITEMS.map(() => '---').join('|') + '|')
  for (const l of [{ key: 'rigid', name: 'かたく付いた（sim/phone.sim.ts と同じ）' }, ...LADDER]) {
    say(`| ${l.name} | ${ITEMS.map((it) => {
      const xs = trials.map((t) => t.a[l.key].err[it.key]).filter(Number.isFinite)
      const tru = trials.map((t) => t.a[l.key].est[it.key] - t.a[l.key].err[it.key]).filter(Number.isFinite)
      return `${sg(mean(xs), it.d)} ${it.unit}${it.pct ? `（${sg((mean(xs) / mean(tru)) * 100, 0)}%）` : ''}`
    }).join(' | ')} |`)
  }
  say()

  say('## ③ 1つずつ変える（ふつうに締めたベルトから、1つだけゆるくする）')
  say()
  say('どれが値を動かすかを分けるため。並びと見方は ② と同じ（かたく付いた形からの変わり方）。いちばん上は比べのもとの「ふつうに締めたベルト」。')
  say()
  levelTable([LADDER.find((l) => l.key === 'snug')!, ...SINGLE])

  // ④ 付け方の確認の手がかり
  say('## ④ 付け方の確認（mount.ts）の手がかり')
  say()
  say(`窓（直近 ${PHONE.window} 秒）ごとの値を、全部の本でまとめた（10% / 50% / 90%）。細かい回転（gyroHf）は ${MOUNT.hfWindow} 秒の移動平均からの角速度のずれ、水平な軸まわりの回転（gyroSwing）は上向きに直交する角速度。` +
    `いまの線：ゆるい ${MOUNT.looseGyroHf} rad/s（記録だけ）、腰以外 ${MOUNT.swingGyro} rad/s、手に持つ ${MOUNT.handGravity} m/s²。「ゆるいの見立て」「腰以外の見立て」は窓の割合（腰以外の見立ては、細かい回転がゆるいの線より下の窓でだけ出る）。`)
  say()
  say('| 付け方 | 細かい回転 gyroHf（rad/s） | 水平な軸まわりの回転 gyroSwing（rad/s） | 平均の加速度（m/s²） | ゆるいの見立て | 腰以外の見立て | 上下の自己相関 | 前後の自己相関 | いちばん小さい上下の加速度（g） | いちばん大きい（g） |')
  say('|---|---|---|---|---|---|---|---|---|---|')
  const qq = (xs: number[], d: number) => `${fx(q(xs, 0.1), d)} / ${fx(q(xs, 0.5), d)} / ${fx(q(xs, 0.9), d)}`
  const mrow = (name: string, as: Agg[]) =>
    say(`| ${name} | ${qq(as.flatMap((a) => a.hf), 2)} | ${qq(as.flatMap((a) => a.swing), 2)} | ${qq(as.flatMap((a) => a.gravity), 2)} | ${pc(mean(as.map((a) => a.loose)))} | ${pc(mean(as.map((a) => a.notWaist)))} | ${fx(med(as.map((a) => a.reg)), 2)} | ${fx(med(as.map((a) => a.apReg)), 2)} | ${fx(med(as.map((a) => a.minG)), 2)} | ${fx(med(as.map((a) => a.peakG)), 2)} |`)
  mrow('かたく付いた', trials.map((t) => t.a.rigid))
  for (const l of LEVELS) mrow(l.name, trials.map((t) => t.a[l.key]))
  say()
  // 秒速 2.5m だけを、実機と並べる
  const t25 = trials.filter((t) => t.speed === '25')
  say(`秒速 2.5m（時速9km）だけを、実機と並べる${real ? `（実機：${real.name}。本人1人）` : '（実機の記録がないので、仮想だけ）'}：`)
  say()
  say('| 付け方 | 細かい回転 gyroHf（rad/s） | 水平な軸まわりの回転（rad/s） | 上下の自己相関 | 前後の自己相関 | いちばん小さい上下の加速度（g） | いちばん大きい（g） | 上下動（cm） | ブレーキ（m/s） | 有効接地時間（ms） |')
  say('|---|---|---|---|---|---|---|---|---|---|')
  const rrow = (name: string, as: Agg[]) =>
    say(`| ${name} | ${qq(as.flatMap((a) => a.hf), 2)} | ${qq(as.flatMap((a) => a.swing), 2)} | ${fx(med(as.map((a) => a.reg)), 2)} | ${fx(med(as.map((a) => a.apReg)), 2)} | ${fx(med(as.map((a) => a.minG)), 2)} | ${fx(med(as.map((a) => a.peakG)), 2)} | ${fx(med(as.map((a) => a.est.bounce)), 2)} | ${fx(med(as.map((a) => a.est.braking)), 3)} | ${fx(med(as.map((a) => a.est.eff)), 0)} |`)
  if (real) rrow('実機（しっかり付けた iPhone）', [real.a])
  rrow('仮想：かたく付いた', t25.map((t) => t.a.rigid))
  for (const l of LADDER) rrow(`仮想：${l.name}`, t25.map((t) => t.a[l.key]))
  say()
  // 角速度の山（Ruiz-Malagón 2023 と比べる）
  say('骨盤の傾きの角速度の山（窓の中のいちばん大きい値の真ん中、°/s。体の座標に直したもの）と、かたく付いた形に対する倍率（本の真ん中）。' +
    'Ruiz-Malagón 2023（ベルトのクリップで腰の後ろに付けた RunScribe 対 印）では、前後の傾きの山が 2.9倍（時速10km）・2.3倍（時速15km）、左右の傾きが 1.5倍・1.6倍だった：')
  say()
  say('| 付け方 | ' + SPEEDS.map((sp) => `${speedName(sp)} 前後の傾き（倍）／左右の傾き（倍）`).join(' | ') + ' |')
  say('|---|' + SPEEDS.map(() => '---').join('|') + '|')
  for (const l of [{ key: 'rigid', name: 'かたく付いた' }, ...LADDER]) {
    say(`| ${l.name} | ${SPEEDS.map((sp) => {
      const ts = trials.filter((t) => t.speed === sp)
      const r = (k: 'tiltRate' | 'oblRate') => `${fx(med(ts.map((t) => t.a[l.key][k])), 0)}（×${fx(med(ts.map((t) => t.a[l.key][k] / t.a.rigid[k])), 2)}）`
      return `${r('tiltRate')} ／ ${r('oblRate')}`
    }).join(' | ')} |`)
  }
  say()
  // ゆるいの線の引き直し：かたく付いた〜ふつうのベルト と ゆるいポーチ〜 を分ける線
  const tightHf = trials.flatMap((t) => ['rigid', 'tight', 'snug'].flatMap((k) => t.a[k].hf))
  const looseHf = trials.flatMap((t) => ['loose', 'floppy'].flatMap((k) => t.a[k].hf))
  const sep = (() => {
    let best = { th: NaN, acc: 0 }
    for (let th = 0.1; th <= 5; th += 0.05) {
      const a = (tightHf.filter((x) => x < th).length / tightHf.length + looseHf.filter((x) => x >= th).length / looseHf.length) / 2
      if (a > best.acc) best = { th, acc: a }
    }
    return best
  })()
  const tightHf99 = q(tightHf, 0.99)
  const looseHf10 = q(looseHf, 0.1)
  say(`ゆるいの線（MOUNT.looseGyroHf）をどこに置けば分かれるか（窓ごと、全部の速さ）：かたく付いた・ぴったり・ふつうのベルトの 99% は ${fx(tightHf99, 2)}、ゆるいポーチ・とてもゆるいポーチの 10% は ${fx(looseHf10, 2)}。` +
    `いちばんよく分ける線は ${fx(sep.th, 2)} rad/s（両方の当たりの平均 ${pc(sep.acc)}）。いまの ${MOUNT.looseGyroHf} では、かたく付いた・ぴったり・ふつうのベルトの窓の ${pc(tightHf.filter((x) => x >= MOUNT.looseGyroHf).length / tightHf.length)} がゆるいと見立てられる。` +
    (real ? `実機のしっかり付けた iPhone の窓は ${qq(real.a.hf, 2)}（10/50/90%）。` : ''))
  say()

  say('細かい回転（gyroHf）の真ん中を速さごとに（rad/s）。速いほど、かたく付いていても大きい：')
  say()
  say('| 付け方 | ' + SPEEDS.map(speedName).join(' | ') + ' |')
  say('|---|' + SPEEDS.map(() => '---').join('|') + '|')
  for (const l of [{ key: 'rigid', name: 'かたく付いた' }, ...LADDER])
    say(`| ${l.name} | ${SPEEDS.map((sp) => fx(med(trials.filter((t) => t.speed === sp).flatMap((t) => t.a[l.key].hf)), 2)).join(' | ')} |`)
  say()

  // ---- ⑤ 長い走り ----
  const longIds = LONG > 0 ? ids.slice(0, LONG) : ids
  const longs: LongOut[] = []
  const seamJump: { accMs2: number; deg: number; usual: number }[] = []
  const periods: number[] = []
  for (const id of longIds) {
    const subj = Number(id.slice(4))
    const { F, sm } = load(id, '25')
    const on = F.contacts.map((c) => c.on)
    for (const sc of [{ key: 'rigid', name: 'かたく付いた', plan: { mount: { ...SNUG, lever: [0, 0, 0] as V3 } } }, ...SCENARIOS]) {
      const m0 = typeof sc.plan.mount === 'function' ? sc.plan.mount(0) : sc.plan.mount
      const tr = trackOf(sm, { ...BACK, off: [-m0.lever[0], -m0.lever[1], -m0.lever[2]] })
      const tl = tile(tr, on, SEC + 2)
      if (sc.key === 'rigid') {
        seamJump.push(tl.jump)
        periods.push(tl.period)
      }
      const ms = wobblePhone(tl.track, sc.plan, BASE, { ...NOISE, seed: subj * 31 + 7, rigid: sc.key === 'rigid', to: SEC + 0.5 }).ms
      longs.push({ subj, rigid: sc.key === 'rigid', key: sc.key, ...runLong(ms) })
    }
  }
  say('## ⑤ 長い走り（15分）：走りの途中でゆるむ・傾く・ずれる')
  say()
  say(`${longIds.length} 人の秒速 2.5m の1本から、同じ足の着地から同じ足の着地までを切り出して15分になるまでくり返した（切り出した長さの真ん中 ${fx(med(periods), 1)} 秒。` +
    `つなぎ目の飛び：加速度 ${fx(med(seamJump.map((j) => j.accMs2)), 2)} m/s²〔ふつうの、となりのコマとの差の真ん中は ${fx(med(seamJump.map((j) => j.usual)), 2)}〕・骨盤の向き ${fx(med(seamJump.map((j) => j.deg)), 1)}°（真ん中））。本当の走りは15分ずっと同じなので、値が動けば、それはスマホの揺れのせい。` +
    `見る役（PhoneAnalyzer）を丸ごと通した（基準は 30秒〜3分、5〜12分の平均で置き換え。トレッドミル扱いで、速さでは止めない）。` +
    `「越えた秒」は、線と比べる値（values。上下動・接地は直近 ${PHONE.formHold} 秒ずっと越えていたときだけ越える形）が線以上だった秒の数（全員の合計）と、1秒でも越えた人の数。上下動・接地はいま声にしていない（記録だけ）が、声にしたら声が出たはずの秒。`)
  say()
  say('| 走り方 | ピッチ（−5% より下がった秒・人） | 接地の割合（+15% を越えた秒・人、いちばん大きい値の真ん中） | 上下動（+30%） | ブレーキ（+0.1 m/s） | 上向きの傾きで止めた秒（基準の後の秒に対して）・傾きの最大の真ん中 | ゆるいの見立てが決まった人（決まった秒の真ん中） | ずれた・腰以外が決まった人 | 疲れの見分けの度合いの最大の真ん中（線 2）・崩れ始めが出た人 |')
  say('|---|---|---|---|---|---|---|---|---|')
  for (const sc of [{ key: 'rigid', name: 'かたく付いた（くらべのもと）' }, ...SCENARIOS]) {
    const ls = longs.filter((l) => l.key === sc.key)
    const n = ls.length
    const cell = (k: 'cadence' | 'contact' | 'bounce' | 'braking', d: number) => `${ls.reduce((s, l) => s + l.over[k], 0)} 秒・${ls.filter((l) => l.over[k] > 0).length}/${n} 人（${sg(med(ls.map((l) => l.maxV[k])), d)}${k === 'braking' ? '' : '%'}）`
    const loose = ls.filter((l) => l.looseAt !== null)
    const iss = ls.filter((l) => l.issue !== null)
    say(`| ${sc.name} | ${cell('cadence', 1)} | ${cell('contact', 1)} | ${cell('bounce', 1)} | ${cell('braking', 3)} | ${pc(ls.reduce((s, l) => s + l.upSkip, 0) / Math.max(1, ls.reduce((s, l) => s + l.after, 0)))}・${fx(med(ls.map((l) => l.upMax)), 1)}° | ${loose.length}/${n}（${fx(med(loose.map((l) => l.looseAt!)), 0)} 秒） | ${iss.length ? `${iss.length}/${n}（${[...new Set(iss.map((l) => l.issue))].join('・')}、${fx(med(iss.map((l) => l.issueAt!)), 0)} 秒）` : `0/${n}`} | ${fx(med(ls.map((l) => l.fatMax)), 1)}・${ls.filter((l) => l.onset !== null).length}/${n} |`)
  }
  say()
  // 越えた時刻
  say('線を越えた秒が出た走り方の、初めて越えた時刻（秒、人の真ん中。越えなかった人は除く）：')
  say()
  for (const sc of SCENARIOS) {
    const ls = longs.filter((l) => l.key === sc.key)
    const parts = (['contact', 'bounce', 'braking'] as const)
      .map((k) => {
        const ts = ls.map((l) => l.firstOver[k]).filter((x): x is number => x !== null)
        return ts.length ? `${k === 'contact' ? '接地の割合' : k === 'bounce' ? '上下動' : 'ブレーキ'} ${fx(med(ts), 0)} 秒（${ts.length} 人）` : ''
      })
      .filter(Boolean)
    if (parts.length) say(`- ${sc.name}：${parts.join('、')}`)
  }
  say()

  // ---- まとめ（先頭に入れる） ----
  const sum: string[] = []
  const S = (x = '') => sum.push(x)
  const chg = (key: string, it: Item) => trials.map((t) => change(it, t.a[key].est[it.key], t.a.rigid.est[it.key])).filter(Number.isFinite)
  const it = (k: string) => ITEMS.find((x) => x.key === k)!
  const ladder = (k: string) => LADDER.map((l) => `${l.name} ${sg(med(chg(l.key, it(k))), it(k).pct ? 0 : 2)}${it(k).pct ? '%' : ''}`).join('・')
  const overOf = (key: string, k: string) => {
    const I = it(k)
    return trials.filter((t) => {
      const c = change(I, t.a[key].est[k], t.a.rigid.est[k])
      return I.line! < 0 ? c <= I.line! : c >= I.line!
    }).length
  }
  const L = (key: string) => longs.filter((l) => l.key === key)
  const lOver = (key: string, k: 'cadence' | 'contact' | 'bounce' | 'braking') => `${L(key).filter((l) => l.over[k] > 0).length}/${L(key).length} 人`
  const lMax = (key: string, k: 'cadence' | 'contact' | 'bounce' | 'braking', d: number) => sg(med(L(key).map((l) => l.maxV[k])), d)
  const skip = (key: string) => pc(L(key).reduce((x, l) => x + l.upSkip, 0) / Math.max(1, L(key).reduce((x, l) => x + l.after, 0)))
  const maxAbsCad = Math.max(...LADDER.flatMap((l) => chg(l.key, it('cadence')).map(Math.abs)))
  const N = trials.length
  const hf25 = (key: string) => med(trials.filter((t) => t.speed === '25').flatMap((t) => t.a[key].hf))
  const iss = (key: string) => L(key).filter((l) => l.issue !== null).length
  S('## まとめ')
  S()
  S('ここでの「変わり方」は、同じ走りを、かたく付いたスマホとゆるさのちがうスマホで測ったときの差。アプリは走り始めの自分と比べるので、走りの初めからずっと同じゆるさなら声にはならない。' +
    '外れた声になるのは、走りの途中でゆるさ・傾きが変わったとき（⑤）。ばねの数は研究で測られていないので、段（ぴったり締めたベルト → とてもゆるいポーチ）で振った推し量り。')
  S()
  S(`- **ピッチ（いま声にしている、ただ1つの項目）は、どのゆるさでも変わらない**（${N} 本のどれも ${fx(maxAbsCad, 1)}% 以内。線は −5%）。⑤の途中でゆるむ・傾く・ずれる走りでも、−5% を越えた人は ${longs.filter((l) => l.over.cadence > 0).length} 人。いまの声は、ポーチのゆるさでは外れない`)
  S(`- **上下動はゆるいほど大きく出る**：${ladder('bounce')}（線 +30% を越えた本：ゆるいポーチ ${overOf('loose', 'bounce')}/${N}・とてもゆるい ${overOf('floppy', 'bounce')}/${N}）。` +
    `効くのは上下のばねのやわらかさ（③：上下だけ 5Hz で ${sg(med(chg('vert', it('bounce'))), 0)}%、ずれのばねだけゆるいで ${sg(med(chg('softT', it('bounce'))), 0)}%）。回り・傾き・腕の長さはほとんど効かない。` +
    `走りの途中でゆるむと（⑤ だんだんゆるむ）、いちばん大きい値の真ん中 ${lMax('loosen', 'bounce', 1)}%・越えた ${lOver('loosen', 'bounce')}。上下動を声にするなら、ゆるみを見分ける手がかりが先に要る`)
  S(`- **接地の割合はゆるいほど小さく出る**：${ladder('duty')}。上下のあそび（③：3mm で ${sg(med(chg('gapT', it('duty'))), 0)}%）と、上下のばね（5Hz・あそび 6mm で ${sg(med(chg('vert', it('duty'))), 0)}%）が効く。` +
    `線（+15% の増え）とは逆向きなので、ゆるみで外れた声は出にくい（⑤で越えた人 ${longs.filter((l) => !l.rigid && l.over.contact > 0).length}）。そのかわり、ポーチがゆるむと本当の接地の増え（腰落ち）が隠れる`)
  S(`- **ブレーキがいちばん弱い**：${ladder('braking')} m/s（線 +0.1 を越えた本：ふつうのベルト ${overOf('snug', 'braking')}/${N}・ややゆるいポーチ ${overOf('pouch', 'braking')}/${N}・ゆるいポーチ ${overOf('loose', 'braking')}/${N}）。` +
    `⑤ でも、だんだんゆるむ ${lOver('loosen', 'braking')}・急にずれる ${lOver('slip', 'braking')} が線を越えた。ずっと同じとてもゆるいポーチでも、1秒ごとの値のゆれで ${lOver('floppy', 'braking')} が越えた。いまは声にしていないが、テスト用のページの自由走の「足を前に出しすぎ」はブレーキで言うので、走りの途中でポーチがゆるむと外れる見込み`)
  S(`- **腰の沈み込み**も大きく動く：${ladder('sink')}（記録だけの項目。ポーチの付け方がちがう日どうしは比べられない）`)
  S(`- **傾きだけでは値はほとんど変わらない**：ふつうのベルトのまま 12° 傾いて 1.5cm ずり落ちても、上下動のいちばん大きい値の真ん中 ${lMax('tilt', 'bounce', 1)}%・接地 ${lMax('tilt', 'contact', 1)}%。` +
    `「上向きが 5° より傾いた秒は判定しない」（PHONE.upShiftDeg）は、この形では基準の後の秒の ${skip('tilt')} を止めるだけ。` +
    `急にずれて同時にゆるくなる形（⑤ 急にずれる）では、その止めで、ゆるくなった後の上下動を判定せずに済んだ（いちばん大きい値の真ん中 ${lMax('slip', 'bounce', 1)}%。止めた秒 ${skip('slip')}）。2026-10-19 の 4.6cm と 7.2cm の差は、傾きそのものより、付けた直後にゆるかったせいの見込み（推し量り）`)
  S(`- **付け方の確認（ゆるい）の線 0.5 は、ポーチではなく骨盤そのものの回転で越える**：細かい回転（gyroHf）は、秒速 2.5m でかたく付いていても真ん中 ${fx(hf25('rigid'), 2)} rad/s` +
    `${real ? `で、実機のしっかり付けた iPhone（${fx(med(real.a.hf), 2)}）とほぼ同じ` : ''}。速いほど大きい（④ の速さごとの表）。` +
    `かたく付いた〜ふつうのベルトと、ゆるい〜とてもゆるいポーチを分けるいちばんよい線は ${fx(sep.th, 2)} rad/s（当たり ${pc(sep.acc)}、速さをまたいで1本の線）。`)
  S(`- **ゆるいポーチでは「腰以外」の見立てが出始める**：平均の加速度が大きくなり（手に持つの線 ${MOUNT.handGravity} m/s² を越える窓）、腰以外の見立ての窓がゆるいポーチ ${pc(mean(trials.map((t) => t.a.loose.notWaist)))}・とてもゆるい ${pc(mean(trials.map((t) => t.a.floppy.notWaist)))}。` +
    `⑤ で腰以外が決まった（「腰のベルトに付けてください」と言い、その走りの判定を止める。腰に付けているので外れた声）のは、ゆるいポーチ ${iss('loose')}/${L('loose').length}・とてもゆるい ${iss('floppy')}/${L('floppy').length} 人。` +
    `ずれた（25°）は、12〜14° の傾きでは決まらない`)
  if (real)
    S(`- **実機のポーチはかたい側**：実機のしっかり付けた iPhone の細かい回転（${fx(med(real.a.hf), 2)}）・水平な軸まわりの回転（${fx(med(real.a.swing), 2)}）は、仮想の「かたく付いた」（${fx(hf25('rigid'), 2)}）〜「ぴったり締めたベルト」（${fx(hf25('tight'), 2)}）の段にあり、「ふつうに締めたベルト」（${fx(hf25('snug'), 2)}）より下。` +
      'その日のポーチは「ぴったり」側だった見込み（人がちがうので推し量り）。前後の自己相関（実機 ' + fx(real.a.apReg, 2) + '）が仮想（0.85〜0.92）より低いのは、この揺れのモデルでは説明できない')
  S()
  S('### 実機で確かめること（ポーチの数をモデルに入れるため）')
  S()
  S('- トレッドミル・時速9km（いつもの速さ）・同じ日に、/lab/ の「ふつうに走る」を区間に分けて、3分ずつ：A ベルト（ポーチ）をぴったり締める → B わざとゆるく（スマホがポーチの中で動くくらい）→ C B のまま、スマホを 15° ほど傾けて入れ直す → A をもう一度（はじめと終わりの A で、体の変化と分ける）。区間の境ではベルトを止めて付け直してよい（値は区間ごとの真ん中で比べるので、声の基準は使わない）')
  S('- 各区間の始めに、立ったまま「ポーチを 2cm ほど下に引いて、ぱっと放す」を3回（Smith 2017 と同じやり方）。揺れの減り方から、そのポーチの固有の周波数と減衰の割合が記録の加速度で出る（毎秒60回なので、見えるのは 30Hz まで。ぴったりのベルトの 20Hz 台はぎりぎり）')
  S(`- 見るもの：区間ごとの細かい回転・水平な軸まわりの回転・平均の加速度・上下動・接地の割合・ブレーキ・沈み込みの真ん中を、A に対する変化で並べ、この結果の「ぴったり」「ゆるいポーチ」の行と向き・大きさが合うか。A と B の細かい回転の間に線が引けるか（いまの 0.5 ではなく、仮想では約 ${fx(sep.th, 1)}）。C で上下動・接地が変わらないか（変わらなければ、上向きの傾きで止める PHONE.upShiftDeg は、ゆるみの見分けに置き換えられる）`)
  S('- 長い走り（15分以上のふつうの走り）で、上向きの傾き（記録の upShift）と細かい回転が時間とともに増えるか（ベルトが走りながらゆるむか）')
  S()
  say('## ⑥ 限界（このモデルで分からないこと）')
  say()
  say('- ばねの数：ポーチ・ベルトの中のスマホ（150〜200g）を測った研究は見つからなかった。手がかりは 2.5〜25g の肌のセンサー・ベルトのセンサーの値（ファイルの先頭の LADDER の説明）。回りのばね・あそび・腕の長さは、根拠なしで段をつけて振った')
  say('- ばねの形：軸ごとに別々の、まっすぐなばね（小さい角度）。布のこすれ（摩擦）、ポーチの中ですべって止まる形、いくつもの揺れ方が混ざる形（Smith 2017 で、放した直後の揺れは単純な減る波ではなかった）、背中に押しつける向きだけ当たる形のくわしいところは入っていない')
  say('- 揺さぶる力：骨盤の動きは印から作り、15Hz より上を落としている。着地の衝撃の細かい揺れ（走りでは 10〜30Hz。Play 2022 が引く Cavanagh & Lafortune 1980）が入っていないので、ぴったり・ふつうのベルトの共振（15〜25Hz）を揺さぶる力は実機より小さい側')
  say('- 長い走りは、30秒弱の1本のくり返し。疲れ・速さのゆれ・外の道・坂・信号はない。トレッドミルだけ。走りの途中のゆるみ方・傾き方・ずれ方（⑤）は、考えられる形を置いただけで、実際に起きる大きさ・速さは分からない')
  say('- 付ける場所は腰の後ろの真ん中だけ。横・前のポーチ、ポーチの形（縦・横）、スマホの重さのちがいは見ていない')
  say('- 実機は本人の1本だけで、研究データの人とはちがう人。値そのものは比べられず、近い段を見ただけ')
  say()
  lines.splice(head, 0, ...sum)
  writeFileSync(OUT, lines.join('\n') + '\n')
}, 3_600_000) // ⑤ が長い（1本の15分を見る役に通すのに約4秒 × 28人 × 9通り）
