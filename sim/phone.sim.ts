// 仮想実験（腰スマホの測り方。src/modes/phone/signal.ts の estimate・sink.ts の hipSink）
//   腰スマホの測り方は、これまで手で作った模擬データ（src/modes/phone/simulate.ts。測り方と同じ仮定で作ったもの）でしか確かめていない。
//   ここでは、研究データ（RBDS：Fukuchi 2017、トレッドミル、秒速 2.5・3.5・4.5m、印 150Hz・床反力 300Hz）の骨盤の印から
//   「腰に付けたスマホが出すはずの値」を作り（sim/phone-data.ts）、アプリのコードそのものに通して、床反力と印から出した正解と比べる。
//   線を決めるためではなく、いまの測り方がどれだけ本当の値に合っているかを知るためのもの。
//   ① 仮想の値の作り方が合っているか：simulate.ts の走りを印に直して同じ道に通す・立っている形・アプリの見る役（PhoneAnalyzer）と同じ窓か
//   ② 正解との比べ（人 × 速さ）：ピッチ・有効接地時間・接地の割合・上下動・ブレーキ・腰の沈み込みの、かたより・誤差・人どうしの相関。
//     誤差を「アプリの計算のせい」と「腰という場所のせい（腰の点は重心と同じには動かない）」に分ける
//   ③ 同じ人が速さを変えたときの変化の向きが合うか（アプリは本人の走り始めとの差で見るので、ここがいちばん大事）。同じ速さの中の1秒ごとの揺れを追えているか
//   ④ 付け方をずらす：向きを乱数で回す（前後・左右・ひねり ±20°）・位置を数 cm 動かす・横や前に付ける。同じ走りで値がどれだけ変わるか
//   ⑤ 作り方を変えたとき（微分の前のフィルタ・雑音）に結果がどれだけ動くか、床反力そのもの（重心の加速度）をアプリに通したときの誤差
//   ⑥ 実機の記録（腰の iPhone、ベルト時速9km。RFC_RUNS_DIR にあるとき）を同じ道に通した値と、仮想の値を並べる
//   印から作った値なので、ベルトの中でのスマホの揺れ・着地の衝撃の細かい揺れは入らない。トレッドミルだけ。わざと崩した走りはない（限界は ⑦）
// 動かし方：RBDS_DIR=… [RFC_RUNS_DIR=…] npx vitest run --config sim/vitest.config.ts sim/phone.sim.ts（結果は sim/result-phone.md。約1分）
//   試しに少ない人数で流す：PHONE_SIM_MAX=3（結果の置き場所は SIM_OUT で変えられる）
//   1本ごとの値（測った値・正解）を JSON で書き出す：PHONE_SIM_DUMP=置き場所（次の調べもの用。リポジトリには置かない）
import { expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { rng } from './camera'
import type { V3 } from './rbds'
import {
  PELVIS, apply, comPhone, deviceToBody, heightOf, loadForces, loadPelvisRun, motionOf, mul, pelvisFromMarkers, rotX, rotY, rotZ, smoothRun, stepTruths, virtualPhone,
  type Mat, type PelvisMarker, type PhoneOpts, type Place, type StepTruth, type Virtual,
} from './phone-data'
import { RUNNING } from '../src/core/params'
import { PhoneAnalyzer, dutyOf } from '../src/modes/phone/analyzer'
import { PHONE, PHONE_LIMITS, SINK, SPEED } from '../src/modes/phone/params'
import { estimate, isRunning, resample, type Estimate, type PhoneMeasure } from '../src/modes/phone/signal'
import { hipSink, type SinkEst } from '../src/modes/phone/sink'
import { currentPhoneLog } from '../src/modes/phone/axes'
import { G, simulateRun, simulateStanding, type RunSpec } from '../src/modes/phone/simulate'

const RBDS = process.env.RBDS_DIR
const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const OUT = process.env.SIM_OUT ?? 'sim/result-phone.md'
const MAX = Number(process.env.PHONE_SIM_MAX ?? 0)
const DUMP = process.env.PHONE_SIM_DUMP

// ---- 仮想のスマホの決めごと ----
// 微分の前の低域のフィルタ（Hz）。15 にした理由（数字は、この実験が結果の ②・⑥ に出す）：
//   ・印の位置の雑音（腰の後ろで約 0.04〜0.06mm）は、2回微分すると周波数の2乗で増える。フィルタを通ったあとの加速度の雑音は、15Hz で約 0.1〜0.2 m/s²
//     （1歩の揺れ 約 10 m/s² に比べて小さい）、20Hz で約2倍、30Hz で約5倍になる
//   ・実機の腰の iPhone（2026-11-09、時速9km）の上下の加速度は、12Hz より上が小さい（⑥ の帯ごとの表）
//   ・アプリは毎秒50回に並べ直すので、25Hz より上は使わない。データを出した人たちの処理は 10Hz（Fukuchi 2017 の本文）
//   10Hz・20Hz にしたときの動きは ⑤ に出す（結果はほとんど動かない）
const CUT = 15
// 雑音（実機なみ）。根拠は 2026-11-09 の腰の iPhone（ウエストポーチ）の、立っているいちばん静かな5秒（⑥ に、その記録から出し直した値を出す。
// 体に付けたままなので、体の揺れも少し入った大きめの値）：
//   加速度：となり合うコマの差から出した1コマの雑音 0.015〜0.020 m/s² → 少し大きめの 0.03（simulate.ts の立っているときは 0.05）
//   角速度：同じ出し方で 0.002〜0.005 rad/s → 0.004。一定のずれは、その5秒の平均が 0.001 rad/s 前後 → 機種の差を見て大きめに、1本ごとに標準偏差 0.003
//   時刻：コマの間隔のばらつき 1.47ms（平均 16.67ms。0.1秒より長い途切れは除く）→ 1コマの時刻のばらつき 1.0ms（÷ √2）。値は決まった間隔で測られ、届く時刻だけがばらつく形にした
// 雑音を変えたときの動きは ⑤ に出す（結果はほとんど動かない）
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
// 基本の付け方：腰の後ろの真ん中（左右の PSIS の真ん中）に、縦向き・画面を後ろに向けて付ける（スマホの x＝右・y＝上・z＝後ろ）
const BASE = deviceToBody([90, 0, -90])
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } }
const SPEEDS = ['25', '35', '45']
const speedName = (sp: string) => `秒速${Number(sp) / 10}m`

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const sd = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
const rms = (a: number[]) => Math.sqrt(mean(a.map((x) => x * x)))
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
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
// y を x で直線に当てはめた傾き
const slope = (x: number[], y: number[]) => {
  const mx = mean(x)
  const my = mean(y)
  let s = 0
  let sx = 0
  for (let i = 0; i < x.length; i++) {
    s += (x[i] - mx) * (y[i] - my)
    sx += (x[i] - mx) ** 2
  }
  return s / sx
}
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const sg = (x: number, d: number) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(d) : '-')
const unit3 = (v: V3): V3 => {
  const n = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / n, v[1] / n, v[2] / n]
}
const angle = (a: V3, b: V3) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI
const lines: string[] = []
const say = (s = '') => lines.push(s)

// 帯（Hz）ごとの加速度の大きさ（二乗平均、m/s²）：上下（平均の加速度の向き）と水平（残りの2つの向きを合わせたもの）。
// 毎秒60回に並べ直し、8秒ずつに切って窓（ハン）をかけ、帯の中の波の力を足して平均する
const BANDS: [number, number][] = [[0.5, 4], [4, 8], [8, 12], [12, 16], [16, 20], [20, 25]]
function bandRms(ms: PhoneMeasure[]): { v: number[]; h: number[] } {
  const FS = 60
  const N = 8 * FS
  const { acc } = resample(ms, FS)
  const g: V3 = [mean(acc.map((a) => a[0])), mean(acc.map((a) => a[1])), mean(acc.map((a) => a[2]))]
  const up = unit3(g)
  const e1 = unit3(Math.abs(up[0]) < 0.9 ? [0, up[2], -up[1]] : [-up[2], 0, up[0]])
  const e2: V3 = [up[1] * e1[2] - up[2] * e1[1], up[2] * e1[0] - up[0] * e1[2], up[0] * e1[1] - up[1] * e1[0]]
  const comps = [up, e1, e2].map((e) => acc.map((a) => a[0] * e[0] + a[1] * e[1] + a[2] * e[2]))
  const pw = comps.map(() => BANDS.map(() => 0))
  let segs = 0
  for (let s0 = 0; s0 + N <= acc.length; s0 += N, segs++)
    comps.forEach((x, c) => {
      const seg = x.slice(s0, s0 + N)
      const m = mean(seg)
      const w = seg.map((v, i) => (v - m) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))))
      for (let k = 1; k <= (BANDS[BANDS.length - 1][1] * N) / FS; k++) {
        let re = 0
        let im = 0
        for (let i = 0; i < N; i++) {
          re += w[i] * Math.cos((2 * Math.PI * k * i) / N)
          im += w[i] * Math.sin((2 * Math.PI * k * i) / N)
        }
        const f = (k * FS) / N
        const b = BANDS.findIndex(([lo, hi]) => f >= lo && f < hi)
        if (b >= 0) pw[c][b] += ((re * re + im * im) * 2) / (N * N) / 0.375 // 0.375：ハン窓で減る力の補正
      }
    })
  return { v: pw[0].map((x) => Math.sqrt(x / segs)), h: pw[1].map((x, b) => Math.sqrt((x + pw[2][b]) / segs)) }
}

// 周波数 f（Hz）の波の大きさ（振幅）。直線を引いてから、窓（ハン）をかけて出す
function waveAmp(x: number[], fs: number, f: number): number {
  const n = x.length
  const m = mean(x)
  const d = (x[n - 1] - x[0]) / (n - 1)
  let re = 0
  let im = 0
  let sw = 0
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))
    const v = x[i] - m - d * (i - (n - 1) / 2)
    re += w * v * Math.cos((2 * Math.PI * f * i) / fs)
    im += w * v * Math.sin((2 * Math.PI * f * i) / fs)
    sw += w
  }
  return (2 * Math.hypot(re, im)) / sw
}

// 印の位置の雑音（m、標準偏差）：4回の差（となりとの差を4回くり返す）から。白い雑音なら 4回の差の大きさは √70 倍になり、体の動き（ゆっくり）はほとんど残らない
const markerNoise = (x: number[]) => rms(x.slice(4).map((_, i) => x[i] - 4 * x[i + 1] + 6 * x[i + 2] - 4 * x[i + 3] + x[i + 4])) / Math.sqrt(70)
// その雑音（白い雑音、fps コマ/秒）が、フィルタ（fc）と2回微分を通ったあとの加速度の雑音（m/s²）
function accNoiseAfter(sigma: number, fps: number, fc: number): number {
  let s = 0
  const df = 0.05
  for (let f = df / 2; f < fps / 2; f += df) s += ((2 * Math.PI * f) ** 4 / (1 + (f / (fc / 0.802)) ** 4) ** 2) * df
  return sigma * Math.sqrt(s / (fps / 2))
}

// ---- アプリに通す：直近 PHONE.window 秒の値を、1秒ごとに estimate・hipSink に渡す（analyzer.ts の second と同じ） ----

interface WinTruth {
  cadence: number // 歩/分
  contact: number // ms
  eff: number // ms
  effDuty: number // 有効接地時間 ÷ 1歩の時間
  duty: number // 接地時間 ÷ 1歩の時間
  brake: number // m/s
  bounce: number // cm
  sink: number // cm
  effPoint: number // ms。その点の上下の加速度が 1g を上回る時間
  swing: number // m/s。その点の前後の速さの振れ幅
}
interface Win {
  end: number
  e: Estimate | null // 走っていると見た秒だけ
  s: SinkEst | null
  tr: WinTruth | null
  upErr: number // 上向きのずれ（度）
  fwdErr: number // 前向きのずれ（度）
  gyroRms: number // 角速度の大きさの二乗平均（rad/s）
  peakG: number // 上下の加速度のいちばん大きい値（重力を含む、g）
  minG: number // 同じく、いちばん小さい値（g。0 が自由落下）
}

// その窓の中に、着地から次の着地までがすっぽり入っている歩の正解
function truthIn(steps: StepTruth[], t0: number, t1: number): WinTruth | null {
  const s = steps.filter((x) => x.on >= t0 && x.next <= t1)
  // 1歩の時間が 0.2〜0.6 秒にない歩があれば、接地を数えそこねているので、その窓は使わない
  if (s.length < 3 || s.some((x) => x.step < 0.2 || x.step > 0.6)) return null
  return {
    cadence: 60 / mean(s.map((x) => x.step)),
    contact: mean(s.map((x) => x.contact)) * 1000,
    eff: mean(s.map((x) => x.eff)) * 1000,
    effDuty: mean(s.map((x) => x.eff / x.step)),
    duty: mean(s.map((x) => x.contact / x.step)),
    brake: mean(s.map((x) => x.brake)),
    bounce: mean(s.map((x) => x.bounce)),
    sink: med(s.map((x) => x.sink)), // アプリの沈み込みは窓の中の歩の真ん中なので、正解も真ん中
    effPoint: mean(s.map((x) => x.effPoint)) * 1000,
    swing: mean(s.map((x) => x.swing)),
  }
}

function windowsOf(ms: PhoneMeasure[], steps: StepTruth[] | null, v: Virtual | null): Win[] {
  const out: Win[] = []
  let a = 0
  let b = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a].t > PHONE.window) a++
    const buf = ms.slice(a, b)
    const est = estimate(buf)
    const e = isRunning(est, RUNNING.runSpm) ? est : null
    const w: Win = { end, e, s: e ? hipSink(buf) : null, tr: steps ? truthIn(steps, end - PHONE.window, end) : null, upErr: NaN, fwdErr: NaN, gyroRms: NaN, peakG: NaN, minG: NaN }
    if (e) {
      const vert = buf.map((m) => m.ax * e.up[0] + m.ay * e.up[1] + m.az * e.up[2])
      w.peakG = Math.max(...vert) / G
      w.minG = Math.min(...vert) / G
      if (buf[0].gx !== undefined) w.gyroRms = rms(buf.map((m) => Math.hypot(m.gx!, m.gy!, m.gz!)))
      if (v) {
        const avg = (xs: V3[]): V3 => [mean(xs.map((x) => x[0])), mean(xs.map((x) => x[1])), mean(xs.map((x) => x[2]))]
        w.upErr = angle(e.up, unit3(avg(v.up.slice(a, b))))
        const f = avg(v.fwd.slice(a, b))
        const along = f[0] * e.up[0] + f[1] * e.up[1] + f[2] * e.up[2]
        w.fwdErr = angle(e.forward, unit3([f[0] - along * e.up[0], f[1] - along * e.up[1], f[2] - along * e.up[2]]))
      }
    }
    out.push(w)
  }
  return out
}

// 比べる項目：測った値（アプリ）と正解
type EKey = 'cadence' | 'eff' | 'eff5' | 'duty' | 'bounce' | 'braking' | 'brakingFixed' | 'sink' | 'sinkCt'
const estOf: Record<EKey, (w: Win) => number | null> = {
  cadence: (w) => w.e?.cadence ?? null,
  eff: (w) => w.e?.contactMs ?? null,
  eff5: (w) => w.e?.contactMs5 ?? null,
  duty: (w) => (w.e ? dutyOf(w.e) : null),
  bounce: (w) => w.e?.bounceCm ?? null,
  braking: (w) => w.e?.brakingMs ?? null,
  brakingFixed: (w) => w.e?.brakingFixed ?? null,
  sink: (w) => w.s?.sinkCm ?? null,
  sinkCt: (w) => w.s?.contactMs ?? null,
}
interface Item {
  key: string
  e: EKey
  t: keyof WinTruth
  name: string // 測った値
  truth: string // 正解
  unit: string
  pct: boolean // 変化を割合（%）で見るか（アプリが割合で見る項目）
  d: number // 小数の桁
  main: boolean // まとめの表に出すか
}
const ITEMS: Item[] = [
  { key: 'cadence', e: 'cadence', t: 'cadence', name: 'ピッチ（cadence）', truth: '床反力の着地の間隔', unit: '歩/分', pct: true, d: 1, main: true },
  { key: 'eff', e: 'eff', t: 'eff', name: '有効接地時間（contactMs）', truth: '上下の力が体重を上回る時間', unit: 'ms', pct: true, d: 0, main: true },
  { key: 'eff5', e: 'eff5', t: 'eff', name: '有効接地時間・5Hz でならした値（contactMs5）', truth: '上下の力が体重を上回る時間', unit: 'ms', pct: true, d: 0, main: false },
  { key: 'duty', e: 'duty', t: 'effDuty', name: '接地の割合（有効接地時間 ÷ 1歩の時間）', truth: '同じ決め方（力が体重を上回る時間 ÷ 1歩の時間）', unit: '', pct: true, d: 3, main: true },
  { key: 'dutyTrue', e: 'duty', t: 'duty', name: '接地の割合（上と同じ測った値）', truth: '本当の接地時間（力 > 50N）÷ 1歩の時間。別のものなので、かたよりは決め方の差', unit: '', pct: true, d: 3, main: false },
  { key: 'sinkCt', e: 'sinkCt', t: 'contact', name: '着地から離地まで（sink.ts の sinkCt）', truth: '本当の接地時間（力 > 50N）', unit: 'ms', pct: true, d: 0, main: false },
  { key: 'bounce', e: 'bounce', t: 'bounce', name: '上下動（bounceCm）', truth: 'スマホを付けた点の高さの振れ幅（印）', unit: 'cm', pct: true, d: 2, main: true },
  { key: 'braking', e: 'braking', t: 'brake', name: 'ブレーキ（brakingMs。ジャイロで向きを直した値）', truth: '着地で落ちた速さ（前後の力の力積 ÷ 体の重さ）', unit: 'm/s', pct: false, d: 3, main: true },
  { key: 'brakingFixed', e: 'brakingFixed', t: 'brake', name: 'ブレーキ（brakingFixed。向きを固定した値）', truth: '着地で落ちた速さ（前後の力の力積 ÷ 体の重さ）', unit: 'm/s', pct: false, d: 3, main: false },
  { key: 'sink', e: 'sink', t: 'sink', name: '腰の沈み込み（sinkCm）', truth: '着地から接地中のいちばん低いところまでの下がり（印）', unit: 'cm', pct: true, d: 2, main: true },
]
// 誤差がどこから来るかを分けるための比べ（アプリの値と、その点の本当の動き）。② の2つ目の表にだけ出す
const POINT_ITEMS: Item[] = [
  { key: 'effPoint', e: 'eff', t: 'effPoint', name: '有効接地時間（contactMs）', truth: 'その点の上下の加速度が 1g を上回る時間', unit: 'ms', pct: true, d: 0, main: false },
  { key: 'eff5Point', e: 'eff5', t: 'effPoint', name: '有効接地時間・5Hz でならした値（contactMs5）', truth: 'その点の上下の加速度が 1g を上回る時間', unit: 'ms', pct: true, d: 0, main: false },
  { key: 'swing', e: 'braking', t: 'swing', name: 'ブレーキ（brakingMs。ジャイロで向きを直した値）', truth: 'その点の前後の速さの振れ幅', unit: 'm/s', pct: false, d: 3, main: false },
  { key: 'swingFixed', e: 'brakingFixed', t: 'swing', name: 'ブレーキ（brakingFixed。向きを固定した値）', truth: 'その点の前後の速さの振れ幅', unit: 'm/s', pct: false, d: 3, main: false },
]
const item = (key: string) => ITEMS.find((i) => i.key === key)!

// 1本のまとめ：項目ごとに、測れた秒（正解もある秒）の平均。noise は1秒ごとの「測った − 正解」のばらつき
interface Agg {
  est: Record<string, number>
  tru: Record<string, number>
  noise: Record<string, number>
  n: number // 窓の数
  lost: number // 走っていると見なかった・値を出さなかった窓
}
function agg(wins: Win[]): Agg {
  const o: Agg = { est: {}, tru: {}, noise: {}, n: wins.length, lost: wins.filter((w) => !w.e).length }
  for (const it of [...ITEMS, ...POINT_ITEMS]) {
    const ps = wins.map((w) => [estOf[it.e](w), w.tr ? w.tr[it.t] : null]).filter((p): p is [number, number] => p[0] !== null && p[1] !== null && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    o.est[it.key] = ps.length ? mean(ps.map((p) => p[0])) : NaN
    o.tru[it.key] = ps.length ? mean(ps.map((p) => p[1])) : NaN
    o.noise[it.key] = ps.length ? sd(ps.map((p) => p[0] - p[1])) : NaN
  }
  return o
}

// ---- ① 仮想の値の作り方が合っているか ----

// simulate.ts の走り（毎秒600コマ、付け方なし）から、骨盤の印6つの位置（RBDS の座標・mm、150Hz）を作る：
// 角速度を積み重ねて体の向きに、加速度（重力を引く）を2回積分して位置にし、体の座標で決めた印の場所を運ぶ
const SHAPE: Record<PelvisMarker, V3> = {
  'R.PSIS': [0, -0.045, 0], 'L.PSIS': [0, 0.045, 0], 'R.ASIS': [0.17, -0.12, -0.03], 'L.ASIS': [0.17, 0.12, -0.03],
  'R.Iliac.Crest': [0.08, -0.15, 0.08], 'L.Iliac.Crest': [0.08, 0.15, 0.08],
}
function expRot(w: V3): Mat {
  const th = Math.hypot(w[0], w[1], w[2])
  if (th < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const [x, y, z] = [w[0] / th, w[1] / th, w[2] / th]
  const c = Math.cos(th)
  const s = Math.sin(th)
  const C = 1 - c
  return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]]
}
function markersFromSim(spec: RunSpec): Record<PelvisMarker, V3[]> {
  const HZ = 600
  const ms = simulateRun({ ...spec, fs: HZ, noise: 0, orientation: [0, 0, 0], mount: undefined })
  // 始まりの体の向き（simulate.ts の bodyAt(0)：ねじれ × 前後の傾き）
  let R: Mat = mul(rotZ(spec.yawDeg ?? 0), rotY((spec.tiltDeg ?? 0) + (spec.pitchDeg ?? 0) * Math.sin(((spec.pitchPhase ?? 0) * Math.PI) / 180)))
  let v: V3 = [0, 0, 0]
  let p: V3 = [0, 0, 1]
  let prev: V3 | null = null
  const src = {} as Record<PelvisMarker, V3[]>
  for (const n of PELVIS) src[n] = []
  ms.forEach((m, i) => {
    const a = apply(R, [m.ax, m.ay, m.az])
    a[2] -= G
    if (prev) {
      const vn: V3 = [v[0] + (prev[0] + a[0]) / 2 / HZ, v[1] + (prev[1] + a[1]) / 2 / HZ, v[2] + (prev[2] + a[2]) / 2 / HZ]
      p = [p[0] + (v[0] + vn[0]) / 2 / HZ, p[1] + (v[1] + vn[1]) / 2 / HZ, p[2] + (v[2] + vn[2]) / 2 / HZ]
      v = vn
    }
    prev = a
    if (i % 4 === 0)
      for (const n of PELVIS) {
        const w = apply(R, SHAPE[n])
        src[n].push([(p[0] + w[0]) * 1000, (p[2] + w[2]) * 1000, -(p[1] + w[1]) * 1000])
      }
    const nx = ms[i + 1]
    if (nx) R = mul(R, expRot([(m.gx! + nx.gx!) / 2 / HZ, (m.gy! + nx.gy!) / 2 / HZ, (m.gz! + nx.gz!) / 2 / HZ]))
  })
  return src
}

function checkPart() {
  say('## ① 仮想の値の作り方が合っているか')
  say()
  say('### 模擬の走り（simulate.ts）を印に直して、同じ道に通す')
  say()
  say('simulate.ts の走り（毎秒600コマ）から骨盤の印6つの位置（RBDS と同じ座標・mm・150Hz）を作り、研究データと同じ道（印 → 位置と向き → フィルタ → 微分 → 重力 → スマホの座標）に通して、' +
    'simulate.ts がじかに出すスマホの値（毎秒60コマ、同じ付け方・雑音なし）と1コマずつ比べた。軸・符号・単位のどれかが違えば、相関が下がるか負になる。')
  say()
  say('| 模擬の走り | フィルタ | 加速度 x・y・z の相関 | 加速度の差（二乗平均、m/s²） | 角速度 x・y・z の相関 | 角速度の差（rad/s） | ピッチ 仮想 / じか | 上下動 | ブレーキ | 有効接地時間 | 沈み込み |')
  say('|---|---|---|---|---|---|---|---|---|---|---|')
  const o: V3 = [30, -50, 120]
  const specs: [string, RunSpec][] = [
    ['ピッチ170・上下動8cm・ブレーキ0.3、骨盤の傾き 左右4°・ねじれ6°・前後5°', { cadence: 170, bounceCm: 8, brakingMs: 0.3, seconds: 12, rollDeg: 4, yawDeg: 6, pitchDeg: 5, pitchPhase: 40, seed: 3 }],
    ['ピッチ160・上下動9cm・ブレーキ0.25、1歩ごとの周期のばらつき 2%', { cadence: 160, bounceCm: 9, brakingMs: 0.25, seconds: 12, rollDeg: 4, yawDeg: 6, jitter: 0.02, seed: 5 }],
  ]
  for (const [label, spec] of specs)
    for (const fc of [CUT, 30]) {
      const v = virtualPhone(smoothRun(pelvisFromMarkers(markersFromSim(spec), 150), fc), BACK, deviceToBody(o), { from: 1 })
      const direct = simulateRun({ ...spec, fs: 60, noise: 0, orientation: o }).filter((m) => m.t >= 1 - 1e-9)
      const n = Math.min(v.ms.length, direct.length) - 30
      const col = (ms: PhoneMeasure[], k: 'ax' | 'ay' | 'az' | 'gx' | 'gy' | 'gz') => ms.slice(0, n).map((m) => m[k]!)
      const cs = (['ax', 'ay', 'az', 'gx', 'gy', 'gz'] as const).map((k) => corr(col(v.ms, k), col(direct, k)))
      const dv = (ks: ('ax' | 'ay' | 'az' | 'gx' | 'gy' | 'gz')[]) => rms(ks.flatMap((k) => col(v.ms, k).map((x, i) => x - col(direct, k)[i])))
      const win = (ms: PhoneMeasure[]) => ms.filter((m) => m.t >= 4 && m.t <= 8)
      const [e1, e2] = [estimate(win(v.ms))!, estimate(win(direct))!]
      const [s1, s2] = [hipSink(win(v.ms))!, hipSink(win(direct))!]
      say(`| ${label} | ${fc}Hz | ${cs.slice(0, 3).map((c) => fx(c, 4)).join('・')} | ${fx(dv(['ax', 'ay', 'az']), 3)} | ${cs.slice(3).map((c) => fx(c, 4)).join('・')} | ${fx(dv(['gx', 'gy', 'gz']), 4)} | ` +
        `${fx(e1.cadence, 1)} / ${fx(e2.cadence, 1)} | ${fx(e1.bounceCm, 2)} / ${fx(e2.bounceCm, 2)} | ${fx(e1.brakingMs, 3)} / ${fx(e2.brakingMs, 3)} | ${fx(e1.contactMs, 0)} / ${fx(e2.contactMs, 0)} | ${fx(s1.sinkCm, 2)} / ${fx(s2.sinkCm, 2)} |`)
      // 道がこわれたら気づけるように
      for (const c of cs) expect(c).toBeGreaterThan(0.999)
      expect(Math.abs(e1.cadence - e2.cadence)).toBeLessThan(0.2)
      expect(Math.abs(e1.bounceCm - e2.bounceCm)).toBeLessThan(0.1)
      expect(Math.abs(e1.brakingMs - e2.brakingMs)).toBeLessThan(0.01)
    }
  say()
  say(`加速度の差は、フィルタが模擬の走りの着地・離地の角（力が折れ線で変わるところ）を丸めるぶん。フィルタを 30Hz にすると小さくなる。`)
  say()
  say('### 立っている形')
  say()
  // 骨盤を傾けたまま動かない印：加速度は重力だけ、角速度は 0。simulate.ts の立っているとき（同じ付け方）と同じ値になるはず
  const still = {} as Record<PelvisMarker, V3[]>
  const tilt = mul(rotZ(10), rotY(12))
  for (const n of PELVIS) {
    const w = apply(tilt, SHAPE[n])
    still[n] = Array.from({ length: 600 }, () => [(1 + w[0]) * 1000, (1 + w[2]) * 1000, -(0.5 + w[1]) * 1000] as V3)
  }
  const sr = smoothRun(pelvisFromMarkers(still, 150), CUT)
  const parts: string[] = []
  for (const oo of [[0, 0, 0], [90, 0, -90], [30, -50, 120]] as V3[]) {
    const v = virtualPhone(sr, BACK, deviceToBody(oo))
    const st = simulateStanding({ seconds: 1, orientation: oo })[0]
    const d = Math.max(...v.ms.map((m) => Math.max(Math.abs(m.ax - st.ax), Math.abs(m.ay - st.ay), Math.abs(m.az - st.az), Math.abs(m.gx!), Math.abs(m.gy!), Math.abs(m.gz!))))
    expect(d).toBeLessThan(1e-6)
    expect(isRunning(estimate(v.ms), RUNNING.runSpm)).toBe(false)
    parts.push(`付け方 [${oo.join(', ')}] で加速度（x, y, z）＝（${fx(v.ms[10].ax, 2)}, ${fx(v.ms[10].ay, 2)}, ${fx(v.ms[10].az, 2)}）`)
  }
  say(`動かない印（骨盤は傾けたまま）を通すと、加速度は重力だけ（大きさ ${G}、上向きが正）・角速度は 0 で、simulate.ts の立っているとき（simulateStanding、同じ付け方）と同じ値になった（差は 0.000001 より小さい）：` +
    parts.join('、') + '。付け方 [0, 0, 0] では z（上）に、基本の付け方 [90, 0, -90]（縦向き・画面が後ろ）では y（スマホの上）に重力が出る。見る役は、走っているとは見ない。')
  say()
}

// アプリの見る役（PhoneAnalyzer）にそのまま流したときの直近の測定（last）が、ここの窓の切り方で estimate に渡した値と同じか
function samePath(ms: PhoneMeasure[]): { n: number; diff: number } {
  const an = new PhoneAnalyzer()
  const buf: PhoneMeasure[] = []
  let n = 0
  let diff = 0
  for (const m of ms) {
    const before = an.last
    an.feed(m)
    buf.push(m)
    while (m.t - buf[0].t > PHONE.window) buf.shift()
    if (an.last === before || !an.last) continue
    const e = estimate(buf)
    n++
    if (!e || e.cadence !== an.last.cadence || e.bounceCm !== an.last.bounceCm || e.brakingMs !== an.last.brakingMs || e.contactMs !== an.last.contactMs) diff++
  }
  return { n, diff }
}

// ---- ②〜⑤ 研究データ ----

interface TrialOut {
  id: string
  subj: number
  speed: string
  a: Agg
  upErr: number[]
  fwdErr: number[]
  gyroRms: number
  peakG: number
  minG: number
  dip: { back: number; front: number } // 着地の前 0.1 秒の、上下の加速度（重力を含む、g）のいちばん小さい値（歩の真ん中）：腰の後ろと、骨盤の前（ASIS の真ん中）
  accRms: number
  regularity: number
  apRegularity: number
  ratioV: number
  ratioAP: number
  ratioML: number
  missing: number
  missingBack: number // そのうち、腰の後ろ（左右の PSIS）の欠け
  longest: number
  lineFilled: number
  fitMm: number
  massForce: number
  massInfo: number
  steps: number
  dropped: number // 正解を使わなかった窓
  flipped: boolean
  track: Record<string, { r: number; tru: number; est: number }> // 1本の中で、1秒ごとの値が正解の揺れを追えているか（相関）と、正解・測った値の1秒ごとのばらつき
  noiseZ: number // 腰の後ろの印の位置の雑音（上下、m）
  noiseX: number // 同じく前後
  bands: { v15: number[]; h15: number[]; v30: number[]; h30: number[] } | null // 帯ごとの加速度の大きさ（秒速2.5m だけ。フィルタ 15Hz と 30Hz）
  // 1歩の周波数の、位置の波の大きさ（mm）。微分を使わない確かめ：腰の後ろ（PSIS の真ん中）・前（ASIS の真ん中）の印の前後と上下、重心（床反力 ÷ 体の重さ ÷ (2πf)²）の前後と上下
  wave: { backX: number; frontX: number; comX: number; backZ: number; comZ: number }
  // 印の並び（cm。腰の後ろ＝左右の PSIS の真ん中から、走っている間の平均の向きで）：左右の PSIS の間、骨盤の前（ASIS の真ん中）の前・上、腸骨稜の横・前・上（左右の平均）
  geo: { psis: number; frontX: number; frontZ: number; sideY: number; sideX: number; sideZ: number }
}
// 1本の中で、1秒ごとの測った値と正解の相関（同じ速さの中の小さな揺れを追えているか）
function tracking(wins: Win[]): TrialOut['track'] {
  const o: TrialOut['track'] = {}
  for (const it of ITEMS) {
    const ps = wins.map((w) => [estOf[it.e](w), w.tr ? w.tr[it.t] : null]).filter((p): p is [number, number] => p[0] !== null && p[1] !== null && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    if (ps.length < 10) continue
    const e = ps.map((p) => p[0])
    const t = ps.map((p) => p[1])
    o[it.key] = { r: corr(t, e), tru: it.pct ? (sd(t) / mean(t)) * 100 : sd(t), est: it.pct ? (sd(e) / mean(e)) * 100 : sd(e) }
  }
  return o
}

// 付け方のずらし方（④）。M：その走り・その番の乱数から付け方を作る。small：数 cm・±20° の「付け直しのずれ」に数えるもの
interface Variant {
  key: string
  name: string
  place: Place
  M: (r: () => number) => Mat
  seed: number // 雑音の種に足す数（0 なら基本と同じ雑音）
  small: boolean
  group: string
}
const tilted = (r: () => number) => mul(mul(rotZ((r() * 2 - 1) * 20), mul(rotY((r() * 2 - 1) * 20), rotX((r() * 2 - 1) * 20))), BASE)
const fixed = () => BASE
const VARIANTS: Variant[] = [
  { key: 'seed1', name: '同じ付け方で、雑音だけ変える（1）', place: BACK, M: fixed, seed: 1, small: false, group: '雑音だけ' },
  { key: 'seed2', name: '同じ付け方で、雑音だけ変える（2）', place: BACK, M: fixed, seed: 2, small: false, group: '雑音だけ' },
  { key: 'tilt1', name: '向きを乱数で回す（前後・左右・ひねり ±20°）1', place: BACK, M: tilted, seed: 0, small: true, group: '向きだけ' },
  { key: 'tilt2', name: '向きを乱数で回す 2', place: BACK, M: tilted, seed: 0, small: true, group: '向きだけ' },
  { key: 'tilt3', name: '向きを乱数で回す 3', place: BACK, M: tilted, seed: 0, small: true, group: '向きだけ' },
  { key: 'tilt4', name: '向きを乱数で回す 4', place: BACK, M: tilted, seed: 0, small: true, group: '向きだけ' },
  { key: 'land', name: '横向きに付ける（90° 回す）', place: BACK, M: () => mul(rotX(90), BASE), seed: 0, small: false, group: '向きだけ' },
  { key: 'flip', name: '逆さに付ける（180° 回す）', place: BACK, M: () => mul(rotX(180), BASE), seed: 0, small: false, group: '向きだけ' },
  { key: 'right3', name: '右へ 3cm', place: { ...BACK, off: [0, -0.03, 0] }, M: fixed, seed: 0, small: true, group: '位置を数 cm' },
  { key: 'left3', name: '左へ 3cm', place: { ...BACK, off: [0, 0.03, 0] }, M: fixed, seed: 0, small: true, group: '位置を数 cm' },
  { key: 'up3', name: '上へ 3cm', place: { ...BACK, off: [0, 0, 0.03] }, M: fixed, seed: 0, small: true, group: '位置を数 cm' },
  { key: 'down3', name: '下へ 3cm', place: { ...BACK, off: [0, 0, -0.03] }, M: fixed, seed: 0, small: true, group: '位置を数 cm' },
  { key: 'rear2', name: '後ろへ 2cm（ポーチの厚み）', place: { ...BACK, off: [-0.02, 0, 0] }, M: fixed, seed: 0, small: true, group: '位置を数 cm' },
  { key: 'backR', name: '右後ろ（右の PSIS と右の腸骨稜の間）', place: { w: { 'R.PSIS': 0.5, 'R.Iliac.Crest': 0.5 } }, M: fixed, seed: 0, small: false, group: '別の場所' },
  { key: 'backL', name: '左後ろ（左の PSIS と左の腸骨稜の間）', place: { w: { 'L.PSIS': 0.5, 'L.Iliac.Crest': 0.5 } }, M: fixed, seed: 0, small: false, group: '別の場所' },
  { key: 'sideR', name: '右の横（右の腸骨稜）', place: { w: { 'R.Iliac.Crest': 1 } }, M: fixed, seed: 0, small: false, group: '別の場所' },
  { key: 'sideL', name: '左の横（左の腸骨稜）', place: { w: { 'L.Iliac.Crest': 1 } }, M: fixed, seed: 0, small: false, group: '別の場所' },
  { key: 'front', name: '前（左右の ASIS の真ん中）', place: { w: { 'R.ASIS': 0.5, 'L.ASIS': 0.5 } }, M: fixed, seed: 0, small: false, group: '別の場所' },
]
// 作り方を変える（⑤）。基本の付け方のまま
const SETTINGS: { key: string; name: string; fc: number; noise: PhoneOpts }[] = [
  { key: 'fc10', name: 'フィルタ 10Hz', fc: 10, noise: NOISE },
  { key: 'fc20', name: 'フィルタ 20Hz', fc: 20, noise: NOISE },
  { key: 'clean', name: '雑音なし・時刻のばらつきなし', fc: CUT, noise: {} },
  { key: 'rough', name: '加速度の雑音を 0.5 m/s² に（simulate.ts の実際に近づけた乱れと同じ大きさ）', fc: CUT, noise: { ...NOISE, accNoise: 0.5 } },
]

// 付け方・作り方の表（④⑤）に出す項目。有効接地時間は、付け方を変えてもピッチが変わらないので接地の割合と同じ変化になる。接地の割合だけ出す
const MAIN = ITEMS.filter((i) => i.main && i.key !== 'eff')

interface RbdsOut {
  trials: TrialOut[]
  stat: Record<string, { bias: number; biasPct: number; rmse: number; r: number[]; noise: number }>
  chg: Record<string, { dT: number[]; dE: number[]; dir: number; r: number; slope: number }>
  remount: Record<string, number>
}
function rbdsPart(): RbdsOut | null {
  if (!RBDS) {
    say('（RBDS_DIR がないので ②〜⑤ は飛ばした）')
    say()
    return null
  }
  // 使う人：3つの速さがそろい、3つの速さの床反力の中身がちがう人
  const have = (id: string, sp: string) => existsSync(join(RBDS, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const oneSpeed = all.filter((id) => !SPEEDS.every((sp) => have(id, sp)))
  const forceFile = (id: string, sp: string) => readFileSync(join(RBDS, `${id}runT${sp}forces.txt`))
  const same = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && (forceFile(id, '25').equals(forceFile(id, '35')) || forceFile(id, '35').equals(forceFile(id, '45')) || forceFile(id, '25').equals(forceFile(id, '45'))))
  let ids = all.filter((id) => !oneSpeed.includes(id) && !same.includes(id))
  if (MAX > 0) ids = ids.slice(0, MAX)
  // 名簿の体重（あれば。床反力の平均と比べるだけ）
  const massOf = new Map<number, number>()
  const info = readdirSync(RBDS).find((f) => /^RBDSinfo.*\.txt$/.test(f))
  if (info) {
    const rows = readFileSync(join(RBDS, info), 'utf8').trim().split('\n').map((l) => l.split('\t'))
    const mi = rows[0].indexOf('Mass')
    for (const r of rows.slice(1)) massOf.set(Number(r[0]), Number(r[mi]))
  }

  const trials: TrialOut[] = []
  const vars: Record<string, { subj: number; speed: string; est: Record<string, number>; bounceTrue: number; sinkTrue: number }[]> = {}
  const sets: Record<string, { subj: number; speed: string; a: Agg }[]> = {}
  const com: { subj: number; speed: string; a: Agg }[] = []
  const exact: number[] = [] // 雑音なしで向きだけ変えたときの、値の差（割合）のいちばん大きいもの
  let path: { n: number; diff: number } | null = null
  const failed: string[] = []
  for (const id of ids)
    for (const sp of SPEEDS) {
      const subj = Number(id.slice(4))
      const seed = subj * 10 + SPEEDS.indexOf(sp) + 1
      let run
      let F
      try {
        run = loadPelvisRun(RBDS, id, sp)
        F = loadForces(RBDS, id, sp)
      } catch (err) {
        failed.push(`${id} ${speedName(sp)}：${(err as Error).message}`)
        continue
      }
      const sm = smoothRun(run, CUT)
      const steps = stepTruths(F, heightOf(run, BACK), run.fps, motionOf(sm, BACK))
      const v = virtualPhone(sm, BACK, BASE, { ...NOISE, seed })
      const wins = windowsOf(v.ms, steps, v)
      if (!path) path = samePath(v.ms)
      const es = wins.map((w) => w.e).filter((e): e is Estimate => !!e)
      trials.push({
        id, subj, speed: sp, a: agg(wins),
        upErr: wins.map((w) => w.upErr).filter(Number.isFinite), fwdErr: wins.map((w) => w.fwdErr).filter(Number.isFinite),
        gyroRms: med(wins.map((w) => w.gyroRms)), peakG: med(wins.map((w) => w.peakG)), minG: med(wins.map((w) => w.minG)),
        dip: (() => {
          const of = (p: Place) => {
            const az = motionOf(sm, p).az
            return med(steps.map((x) => Math.min(...az.slice(Math.max(0, Math.round((x.on - 0.1) * run.fps)), Math.round(x.on * run.fps) + 1)) / G + 1))
          }
          return { back: of(BACK), front: of({ w: { 'R.ASIS': 0.5, 'L.ASIS': 0.5 } }) }
        })(),
        accRms: med(es.map((e) => e.accRms)), regularity: med(es.map((e) => e.regularity)), apRegularity: med(es.map((e) => e.apRegularity)),
        ratioV: med(es.map((e) => e.ratioV)), ratioAP: med(es.map((e) => e.ratioAP)), ratioML: med(es.map((e) => e.ratioML)),
        missing: run.missing, missingBack: run.missingBy['R.PSIS'] + run.missingBy['L.PSIS'], longest: run.longest, lineFilled: run.lineFilled, fitMm: run.fitMm,
        massForce: F.bw / G, massInfo: massOf.get(subj) ?? NaN, steps: steps.length, dropped: wins.filter((w) => !w.tr).length, flipped: F.flipped,
        track: tracking(wins),
        noiseZ: markerNoise(heightOf(run, BACK)), noiseX: markerNoise(run.pos['R.PSIS'].map((x, f) => (x[0] + run.pos['L.PSIS'][f][0]) / 2)),
        bands: null,
        geo: (() => {
          const g = run.shape
          const cm = (x: number) => x * 100
          return {
            psis: cm(Math.hypot(g['L.PSIS'][0] - g['R.PSIS'][0], g['L.PSIS'][1] - g['R.PSIS'][1], g['L.PSIS'][2] - g['R.PSIS'][2])),
            frontX: cm((g['R.ASIS'][0] + g['L.ASIS'][0]) / 2), frontZ: cm((g['R.ASIS'][2] + g['L.ASIS'][2]) / 2),
            sideY: cm((g['L.Iliac.Crest'][1] - g['R.Iliac.Crest'][1]) / 2), sideX: cm((g['R.Iliac.Crest'][0] + g['L.Iliac.Crest'][0]) / 2), sideZ: cm((g['R.Iliac.Crest'][2] + g['L.Iliac.Crest'][2]) / 2),
          }
        })(),
        wave: (() => {
          const f = 1 / mean(steps.map((x) => x.step))
          const midOf = (a: PelvisMarker, b: PelvisMarker, k: number) => run.pos[a].map((x, i) => (x[k] + run.pos[b][i][k]) / 2)
          const w2 = (2 * Math.PI * f) ** 2
          const mass = F.bw / G
          return {
            backX: waveAmp(midOf('R.PSIS', 'L.PSIS', 0), run.fps, f) * 1000, frontX: waveAmp(midOf('R.ASIS', 'L.ASIS', 0), run.fps, f) * 1000,
            comX: (waveAmp(F.fap, F.rate, f) / mass / w2) * 1000, backZ: waveAmp(midOf('R.PSIS', 'L.PSIS', 2), run.fps, f) * 1000, comZ: (waveAmp(F.fz, F.rate, f) / mass / w2) * 1000,
          }
        })(),
      })
      if (sp === '25') {
        const b15 = bandRms(v.ms)
        const b30 = bandRms(virtualPhone(smoothRun(run, 30), BACK, BASE, { ...NOISE, seed }).ms)
        trials[trials.length - 1].bands = { v15: b15.v, h15: b15.h, v30: b30.v, h30: b30.h }
      }
      // ④ 付け方をずらす
      const r = rng(seed * 7919).u
      for (const vr of VARIANTS) {
        const vv = virtualPhone(sm, vr.place, vr.M(r), { ...NOISE, seed: seed + vr.seed * 1000 })
        const st = vr.place === BACK ? steps : stepTruths(F, heightOf(run, vr.place), run.fps)
        ;(vars[vr.key] ??= []).push({ subj, speed: sp, est: agg(windowsOf(vv.ms, steps, null)).est, bounceTrue: mean(st.map((x) => x.bounce)), sinkTrue: med(st.map((x) => x.sink)) })
      }
      ;(vars.base ??= []).push({ subj, speed: sp, est: trials[trials.length - 1].a.est, bounceTrue: mean(steps.map((x) => x.bounce)), sinkTrue: med(steps.map((x) => x.sink)) })
      // 雑音なしで向きだけ変える（秒速3.5m だけ）：理屈では値は変わらない
      if (sp === '35') {
        const clean = (M: Mat) => agg(windowsOf(virtualPhone(sm, BACK, M).ms, steps, null)).est
        const b = clean(BASE)
        for (const M of [tilted(r), mul(rotX(180), BASE)]) {
          const x = clean(M)
          for (const it of MAIN) if (Number.isFinite(x[it.key]) && Number.isFinite(b[it.key])) exact.push(Math.abs(x[it.key] - b[it.key]) / Math.abs(b[it.key]))
        }
      }
      // ⑤ 作り方を変える
      for (const s of SETTINGS) {
        const vv = virtualPhone(s.fc === CUT ? sm : smoothRun(run, s.fc), BACK, BASE, { ...s.noise, seed })
        ;(sets[s.key] ??= []).push({ subj, speed: sp, a: agg(windowsOf(vv.ms, steps, null)) })
      }
      com.push({ subj, speed: sp, a: agg(windowsOf(comPhone(F, BASE, { ...NOISE, seed }), steps, null)) })
    }

  const subjects = [...new Set(trials.map((t) => t.subj))]
  const full = subjects.filter((s) => SPEEDS.every((sp) => trials.some((t) => t.subj === s && t.speed === sp)))
  const at = (rows: { subj: number; speed: string }[], s: number, sp: string) => rows.findIndex((t) => t.subj === s && t.speed === sp)

  say('## ② 正解との比べ（研究データ RBDS、人 × 速さ）')
  say()
  say(`使ったのは ${subjects.length} 人 × 3つの速さ（秒速 2.5・3.5・4.5m ＝ 時速 9・12.6・16.2km、トレッドミル、各30秒）の ${trials.length} 本。` +
    (same.length || oneSpeed.length
      ? `使わなかった人：${same.length ? `${same.map((s) => s.slice(4)).join('・')}（速さのちがうファイルの中身が同じで、速さを比べられない）` : ''}${same.length && oneSpeed.length ? '、' : ''}` +
        `${oneSpeed.length ? `${oneSpeed.map((s) => s.slice(4)).join('・')}（速さが1つしかない）` : ''}。`
      : '') +
    (MAX > 0 ? `**試しの流し（PHONE_SIM_MAX=${MAX}）。**` : '') +
    (failed.length ? `読めなかった走り：${failed.join('、')}。` : ''))
  say()
  say(`仮想のスマホ：腰の後ろの真ん中（左右の PSIS の印の真ん中）に、縦向き・画面を後ろに向けて付けた形。微分の前のフィルタ ${CUT}Hz、毎秒60コマ、` +
    `雑音は 加速度 ${NOISE.accNoise} m/s²・角速度 ${NOISE.gyroNoise} rad/s（一定のずれ ${NOISE.gyroBias}）・時刻のばらつき ${(NOISE.jitter! * 1000).toFixed(1)}ms。` +
    `アプリと同じく、直近 ${PHONE.window} 秒の値を1秒ごとに estimate・hipSink に渡し（1本に ${trials[0]?.a.n ?? '-'} 個の窓）、走っていると見た秒の値を1本ぶん平均した。正解も、同じ窓に入る歩から出して平均した。`)
  say()
  say('正解の決め方（1歩ずつ。床反力 300Hz と、ならす前の印 150Hz から）：接地＝上下の力が 50N を超えている間。1歩の時間＝着地から次の着地まで（ピッチ＝60 ÷ 1歩の時間）。' +
    '有効接地時間＝接地の中で、上下の力が体重（走っている間の上下の力の平均）を上回っている時間。ブレーキ＝前後の力を着地から積分していき、いちばん下がったところ（減速の終わり）までの力積 ÷ 体の重さ＝着地で落ちた速さ（m/s）。' +
    '上下動＝スマホを付けた点の印の高さの、着地から次の着地までの振れ幅。腰の沈み込み＝その高さの、着地のときから接地中のいちばん低いところまでの下がり。')
  say()
  const lost = trials.reduce((s, t) => s + t.a.lost, 0)
  const nwin = trials.reduce((s, t) => s + t.a.n, 0)
  const dropped = trials.reduce((s, t) => s + t.dropped, 0)
  say(`- 見る役が値を出さなかった窓（走っていないと見た・1歩の周期が見つからない）：${lost} / ${nwin}。床反力の接地を数えそこねて正解を使わなかった窓：${dropped} / ${nwin}`)
  if (path) {
    say(`- アプリの見る役（PhoneAnalyzer）に1本をそのまま流したときの直近の測定と、ここの窓の切り方で estimate に渡した値：${path.n} 回のうち、ちがったのは ${path.diff} 回（同じ窓を見ている）`)
    expect(path.diff).toBe(0)
  }
  say(`- 印の欠け：6つの印 × ${trials.length} 本で、欠けていたコマは合わせて ${trials.reduce((s, t) => s + t.missing, 0)}（全体の ${fx((trials.reduce((s, t) => s + t.missing, 0) / (trials.length * 6 * 4500)) * 100, 2)}%、いちばん長い欠け ${Math.max(...trials.map((t) => t.longest))} コマ）。` +
    `ほかの印が3つそろわず直線でつないだコマ：${trials.reduce((s, t) => s + t.lineFilled, 0)}。スマホの位置に使う腰の後ろ（左右の PSIS）の欠けは ${trials.reduce((s, t) => s + t.missingBack, 0)} コマ（${trials.filter((t) => t.missingBack > 0).length} 本）`)
  say(`- 印6つを硬い塊として重ねたときの残り（1本ごとの二乗平均）：真ん中 ${fx(med(trials.map((t) => t.fitMm)), 1)}mm、いちばん大きい ${fx(Math.max(...trials.map((t) => t.fitMm)), 1)}mm。骨盤の印は皮膚の上なので、硬い塊からは数 mm ずれる（向きにだけ使う）`)
  {
    const nz = med(trials.map((t) => t.noiseZ))
    const nx = med(trials.map((t) => t.noiseX))
    const worst = Math.max(...trials.map((t) => Math.max(t.noiseZ, t.noiseX)))
    say(`- 印の位置の雑音（腰の後ろ、4回の差から見積もった1コマの雑音。1本ごと）：上下 真ん中 ${fx(nz * 1000, 3)}mm・前後 ${fx(nx * 1000, 3)}mm（いちばん大きい走りで ${fx(worst * 1000, 3)}mm）。` +
      `これがフィルタ（${CUT}Hz）と2回微分を通ると、加速度で 上下 約 ${fx(accNoiseAfter(nz, 150, CUT), 2)}・前後 約 ${fx(accNoiseAfter(nx, 150, CUT), 2)} m/s²（いちばん大きい走りで ${fx(accNoiseAfter(worst, 150, CUT), 2)}）。` +
      `フィルタを 10Hz にすると ${fx(accNoiseAfter(nx, 150, 10) / accNoiseAfter(nx, 150, CUT), 2)} 倍、20Hz で ${fx(accNoiseAfter(nx, 150, 20) / accNoiseAfter(nx, 150, CUT), 1)} 倍、30Hz で ${fx(accNoiseAfter(nx, 150, 30) / accNoiseAfter(nx, 150, CUT), 1)} 倍（足した実機なみの雑音は ${NOISE.accNoise} m/s²）`)
  }
  if (info) {
    const dm = trials.map((t) => t.massForce - t.massInfo).filter(Number.isFinite)
    say(`- 体の重さ：床反力の平均 ÷ ${G}（正解のブレーキを割る値）と、名簿の体重の差は 平均 ${sg(mean(dm), 1)}kg・ばらつき ${fx(sd(dm), 1)}kg`)
  }
  say(`- 前後の力の向き：接地の始めの3割の平均が負（ブレーキ）になる向きにそろえる。逆にした走りは ${trials.filter((t) => t.flipped).length} 本`)
  say()

  // 項目 × 速さの表
  say('表の読み方：かたより＝測った値 − 正解の平均（かっこは正解に対する割合）。誤差＝その二乗平均。人どうしの相関＝その速さの中で、正解が大きい人ほど測った値も大きいか（1 に近いほどよい）。' +
    '1秒ごとのふらつき＝1本の中での「測った値 − 正解」のばらつき（1秒ごとの値がどれだけ当てにならないか）。')
  say()
  const stat: RbdsOut['stat'] = {}
  const table = (items: Item[]) => {
    say('| 測った値 | 正解 | 速さ | 人 | 正解 平均 ± 人どうしのばらつき | 測った値 | かたより | 誤差 | 人どうしの相関 | 1秒ごとのふらつき |')
    say('|---|---|---|---|---|---|---|---|---|---|')
    for (const it of items) {
      const u = it.unit ? ` ${it.unit}` : ''
      const rs: number[] = []
      for (const sp of SPEEDS) {
        const ts = trials.filter((t) => t.speed === sp && Number.isFinite(t.a.est[it.key]))
        const e = ts.map((t) => t.a.est[it.key])
        const tr = ts.map((t) => t.a.tru[it.key])
        const d = e.map((x, i) => x - tr[i])
        const r = corr(tr, e)
        rs.push(r)
        say(`| ${it.name} | ${it.truth} | ${speedName(sp)} | ${ts.length} | ${fx(mean(tr), it.d)} ± ${fx(sd(tr), it.d)}${u} | ${fx(mean(e), it.d)} ± ${fx(sd(e), it.d)} | ${sg(mean(d), it.d)}（${sg((mean(d) / mean(tr)) * 100, 0)}%） | ${fx(rms(d), it.d)} | ${fx(r, 2)} | ${fx(rms(ts.map((t) => t.a.noise[it.key])), it.d)} |`)
      }
      const ts = trials.filter((t) => Number.isFinite(t.a.est[it.key]))
      const d = ts.map((t) => t.a.est[it.key] - t.a.tru[it.key])
      stat[it.key] = { bias: mean(d), biasPct: (mean(d) / mean(ts.map((t) => t.a.tru[it.key]))) * 100, rmse: rms(d), r: rs, noise: rms(ts.map((t) => t.a.noise[it.key])) }
    }
    say()
  }
  table(ITEMS)
  const noSink = trials.filter((t) => !Number.isFinite(t.a.est.sink))
  {
    const bySpeed = (get: (t: TrialOut) => number, d: number) => SPEEDS.map((sp) => {
      const xs = trials.filter((t) => t.speed === sp).map(get)
      return `${speedName(sp)} ${fx(med(xs), d)}（${fx(Math.min(...xs), d)}〜${fx(Math.max(...xs), d)}）`
    }).join('・')
    say(`- 沈み込みと「着地から離地まで」が、速いほど大きく出る理由：sink.ts は「空中の間の上下の加速度はほぼ 0g（自由落下）」とみなし、1歩の区切りの中のいちばん小さい値と山の間の ${SINK.landFrac * 100}% の高さを、着地・離地の線にしている。` +
      `仮想の腰の後ろでは、着地の前に 0g より下がる谷がある（着地の前 0.1 秒のいちばん小さい値、g。人の真ん中〔小〜大〕：${bySpeed((t) => t.dip.back, 2)}）。` +
      `同じときの骨盤の前（ASIS の真ん中）は ${bySpeed((t) => t.dip.front, 2)} と浅いので、骨盤が前後に傾く動きで、腰の後ろが重心より速く下がっている（フィルタのせいではない：10・20Hz に変えても、沈み込みのかたよりは変わらない。⑤）。` +
      '谷が深いと線が 0g より下に来て、空中の間も線の上になるので、離地を遅く・着地を早く取り、接地を長く数える')
    say(`- 腰の沈み込みを1秒も出せなかった走り：${noSink.length} 本${noSink.length ? `（${noSink.map((t) => `${t.id.slice(4)} ${speedName(t.speed)}`).join('、')}）` : ''}。` +
      '上と同じ理由で、線より上が1歩の区切りの端まで続いた歩は使わない（sink.ts の決まり）ので、使える歩が足りなくなった')
  }
  say()
  say('### 誤差はどこから来るか：アプリの計算か、腰という場所か')
  say()
  say('床反力の正解は、体の重心の動き。腰のスマホが測るのは、腰のその点の動きで、重心とは同じではない（骨盤は1歩ごとに回り、脚や腕の振りの反動でも動く）。' +
    'そこで、その点が本当にした動き（ならした印から、じかに出した値）を間に置いて、誤差を2つに分けた：アプリの値 − その点の本当の動き（アプリの計算の誤差：向きの見立て・1歩の切り方・積分・並べ直し）と、' +
    'その点の本当の動き − 床反力の正解（腰という場所のせい。どんなに正しく計算しても残る）。')
  say()
  say('アプリの値と、その点の本当の動き：')
  say()
  table(POINT_ITEMS)
  say('その点の本当の動きと、床反力の正解（重心）：')
  say()
  say('| その点の本当の動き | 床反力の正解 | 速さ | 人 | 床反力の正解 平均 | その点の本当の動き 平均 | 差 | 人どうしの相関 |')
  say('|---|---|---|---|---|---|---|---|')
  for (const [pk, fk, d] of [['effPoint', 'eff', 0], ['swing', 'braking', 3]] as const) {
    const pi = POINT_ITEMS.find((i) => i.key === pk)!
    const fi = item(fk)
    for (const sp of SPEEDS) {
      const ts = trials.filter((t) => t.speed === sp && Number.isFinite(t.a.tru[pk]) && Number.isFinite(t.a.tru[fk]))
      const a = ts.map((t) => t.a.tru[fk])
      const b = ts.map((t) => t.a.tru[pk])
      say(`| ${pi.truth} | ${fi.truth} | ${speedName(sp)} | ${ts.length} | ${fx(mean(a), d)} ${fi.unit} | ${fx(mean(b), d)} | ${sg(mean(b) - mean(a), d)}（${sg((mean(b) / mean(a) - 1) * 100, 0)}%） | ${fx(corr(a, b), 2)} |`)
    }
  }
  say()
  {
    const rx = trials.map((t) => t.wave.backX / t.wave.comX)
    const rz = trials.map((t) => t.wave.backZ / t.wave.comZ)
    say(`- 微分を使わない確かめ（1歩の周波数の、位置の波の大きさ。重心は床反力 ÷ 体の重さ ÷ (2πf)²）：前後は、腰の後ろの印 真ん中 ${fx(med(trials.map((t) => t.wave.backX)), 1)}mm・骨盤の前の印（ASIS の真ん中）${fx(med(trials.map((t) => t.wave.frontX)), 1)}mm に対して、` +
      `重心 ${fx(med(trials.map((t) => t.wave.comX)), 1)}mm。印 ÷ 重心は 真ん中 ${fx(med(rx), 1)} 倍（${fx(Math.min(...rx), 1)}〜${fx(Math.max(...rx), 1)} 倍）。骨盤の前でも同じくらいなので、骨盤が回るせいではなく、骨盤ごと前後に動いている。` +
      `上下は、腰の後ろの印 ${fx(med(trials.map((t) => t.wave.backZ)), 1)}mm・重心 ${fx(med(trials.map((t) => t.wave.comZ)), 1)}mm で、印 ÷ 重心は 真ん中 ${fx(med(rz), 2)} 倍（${fx(Math.min(...rz), 2)}〜${fx(Math.max(...rz), 2)} 倍）`)
    say(`- つまり、腰の点の前後の速さの振れ幅は、重心のブレーキ（着地で落ちた速さ）とは別のもの。前後の動きは重心の約 ${fx(med(rx), 0)} 倍あり、人どうしの大小も合わない（上の表の相関）。` +
      '脚を前後に振る反動で、骨盤と上体が重心に対して前後に動くためと考えられる（推測。脚の印から重心を出して確かめてはいない）')
  }
  const ups = trials.flatMap((t) => t.upErr)
  say(`- 上向きの見立て（数歩の平均の加速度の向き）と、本当の上向き（その窓の平均）のずれ：真ん中 ${fx(med(ups), 1)}°、上から1割 ${fx(q(ups, 0.9), 1)}°、いちばん大きい ${fx(Math.max(...ups), 1)}°`)
  for (const sp of SPEEDS) {
    const f = trials.filter((t) => t.speed === sp).flatMap((t) => t.fwdErr)
    say(`- 前向きの見立て（${speedName(sp)}）と、本当の進む向きのずれ：真ん中 ${fx(med(f), 1)}°、上から1割 ${fx(q(f, 0.9), 1)}°。前と後ろを取り違えた窓（90° より大きい）：${f.filter((x) => x > 90).length} / ${f.length}`)
  }
  say()

  // ③ 同じ人が速さを変えたとき
  say('## ③ 同じ人が速さを変えたとき、変化の向きが合うか')
  say()
  say(`3つの速さがそろった ${full.length} 人。となりの速さ（秒速 2.5→3.5m、3.5→4.5m）に上げたときの、同じ人の中の変化を、正解と測った値で比べた（${full.length * 2} 組）。` +
    '変化は、アプリが割合で見る項目は遅いほうの値に対する割合（%）、ブレーキはアプリと同じく差（m/s）。向きが合った割合＝正解が増えたときに測った値も増えた（減ったときに減った）組の割合。' +
    '傾き＝正解の変化が 1 のとき、測った値の変化がいくつか（1 ならそのまま）。')
  say()
  say('| 測った値 | 正解の変化 平均（小さい〜大きい） | 測った値の変化 平均 | 向きが合った | 変化どうしの相関 | 傾き | 変化の誤差（二乗平均） | 秒速 2.5→4.5m：向き | 相関 |')
  say('|---|---|---|---|---|---|---|---|---|')
  const change = (rows: { subj: number; speed: string; est: Record<string, number>; tru: Record<string, number> }[], it: Item, from: string, to: string) => {
    const dT: number[] = []
    const dE: number[] = []
    for (const s of full) {
      const a = rows[at(rows, s, from)]
      const b = rows[at(rows, s, to)]
      if (!a || !b || ![a.est[it.key], b.est[it.key], a.tru[it.key], b.tru[it.key]].every(Number.isFinite)) continue
      dT.push(it.pct ? (b.tru[it.key] / a.tru[it.key] - 1) * 100 : b.tru[it.key] - a.tru[it.key])
      dE.push(it.pct ? (b.est[it.key] / a.est[it.key] - 1) * 100 : b.est[it.key] - a.est[it.key])
    }
    return { dT, dE }
  }
  const dir = (dT: number[], dE: number[]) => dT.filter((x, i) => Math.sign(x) === Math.sign(dE[i])).length / dT.length
  const mainRows = trials.map((t) => ({ subj: t.subj, speed: t.speed, est: t.a.est, tru: t.a.tru }))
  const chg: RbdsOut['chg'] = {}
  for (const it of ITEMS) {
    const a = change(mainRows, it, '25', '35')
    const b = change(mainRows, it, '35', '45')
    const dT = [...a.dT, ...b.dT]
    const dE = [...a.dE, ...b.dE]
    const w = change(mainRows, it, '25', '45')
    const u = it.pct ? '%' : ` ${it.unit}`
    const d = it.pct ? 1 : it.d
    chg[it.key] = { dT, dE, dir: dir(dT, dE), r: corr(dT, dE), slope: slope(dT, dE) }
    say(`| ${it.name}${it.key === 'dutyTrue' ? '／本当の接地の割合' : ''} | ${sg(mean(dT), d)}${u}（${sg(Math.min(...dT), d)}〜${sg(Math.max(...dT), d)}） | ${sg(mean(dE), d)}${u} | ${fx(dir(dT, dE) * 100, 0)}%（${dT.length} 組） | ${fx(corr(dT, dE), 2)} | ${fx(slope(dT, dE), 2)} | ${fx(rms(dE.map((x, i) => x - dT[i])), d)}${u} | ${fx(dir(w.dT, w.dE) * 100, 0)}% | ${fx(corr(w.dT, w.dE), 2)} |`)
  }
  say()
  {
    const site = (pk: string, fk: string) => SPEEDS.map((sp) => {
      const ts = trials.filter((t) => t.speed === sp)
      return `${speedName(sp)} ${sg((mean(ts.map((t) => t.a.tru[pk])) / mean(ts.map((t) => t.a.tru[fk])) - 1) * 100, 0)}%`
    }).join('・')
    say(`速さを変えると、どの人も同じ向きに大きく動く項目（ピッチ）は、向きが合いやすい。有効接地時間・接地の割合は、腰という場所のせいのかたよりが速さで変わる（② の2つ目の表。その点の値 ÷ 床反力の正解：${site('effPoint', 'eff')}）ので、` +
      '速く走るほど正解より長めに出て、速さをまたぐと変化が小さく出る（接地の割合は向きが逆になる組が多い）。変化どうしの相関は、その一律のずれを除いた「人ごとの変化の大小」が合うかを表す。' +
      `アプリは、外では速さが基準から ±${SPEED.band * 100}% 外れた秒は判定しない（SPEED.band）ので、速さをまたいだ比べそのものは使っていない。` +
      'ここで見たのは速さを変えたときの変化で、同じ速さの中でフォームが変わったとき（疲れ・崩し）ではない（⑦）。')
  }
  say()
  say('### 同じ速さの中の、1秒ごとの小さな揺れを追えているか')
  say()
  say(`1本（同じ速さ・30秒）の中でも、値は1秒ごとに少し揺れる（ふつうの走りの自然な揺れ）。1秒ごとの測った値（直近 ${PHONE.window} 秒の窓）と、同じ窓の正解の相関を1本ずつ出した。` +
    '正解の揺れが小さい（雑音と同じくらい）と相関は下がるので、「追えない」ことの証明ではないが、同じ速さの中の変化を見る材料は、このデータではこれだけ。')
  say()
  say('| 測った値 | 正解の1秒ごとのばらつき（1本の中、真ん中） | 測った値のばらつき | 1本の中の相関：真ん中（下から1割〜上から1割） | 相関が 0.5 以上の走り |')
  say('|---|---|---|---|---|')
  for (const it of ITEMS) {
    const xs = trials.map((t) => t.track[it.key]).filter((x) => x && Number.isFinite(x.r))
    const u = it.pct ? '%' : ` ${it.unit}`
    const d = it.pct ? 2 : it.d
    say(`| ${it.name}${it.key === 'dutyTrue' ? '／本当の接地の割合' : ''} | ${fx(med(xs.map((x) => x.tru)), d)}${u} | ${fx(med(xs.map((x) => x.est)), d)}${u} | ${fx(med(xs.map((x) => x.r)), 2)}（${fx(q(xs.map((x) => x.r), 0.1), 2)}〜${fx(q(xs.map((x) => x.r), 0.9), 2)}） | ${xs.filter((x) => x.r >= 0.5).length} / ${xs.length} |`)
  }
  say()

  // ④ 付け方をずらす
  say('## ④ 付け方をずらしたとき（同じ走りで、付け方だけ変える）')
  say()
  say('基本の付け方（腰の後ろの真ん中・縦向き）で測った値からの変化を、1本ずつ出して平均した（かっこの前が平均、± が走りごとのばらつき）。割合で見る項目は %、ブレーキは m/s。' +
    '「その点の本当の値」は、その場所の印の高さから出した上下動・沈み込みが、腰の後ろの真ん中とどれだけちがうか（測り方ではなく、体のその場所の動きそのものの差）。' +
    '向きは体の前後・左右・ひねりの軸まわりに ±20° の一様な乱数（種は走りごとに決めている）。位置は骨盤といっしょに動くとして、体の座標でずらした。雑音の出方は基本と同じ種。')
  say()
  say(`| 付け方 | ${MAIN.map((i) => i.name.replace(/（.*/, '')).join(' | ')} | その点の本当の上下動 | その点の本当の沈み込み |`)
  say(`|---|${MAIN.map(() => '---').join('|')}|---|---|`)
  const base = vars.base
  const delta = (key: string, it: Item) => vars[key].map((x, i) => (it.pct ? (x.est[it.key] / base[i].est[it.key] - 1) * 100 : x.est[it.key] - base[i].est[it.key])).filter(Number.isFinite)
  const cell = (xs: number[], it: Item) => `${sg(mean(xs), it.pct ? 1 : it.d)} ± ${fx(sd(xs), it.pct ? 1 : it.d)}${it.pct ? '%' : ''}`
  let group = ''
  for (const vr of VARIANTS) {
    if (vr.group !== group) {
      group = vr.group
      say(`| **${group}** |${MAIN.map(() => ' ').join('|')}| | |`)
    }
    const bt = vars[vr.key].map((x, i) => (x.bounceTrue / base[i].bounceTrue - 1) * 100)
    const stt = vars[vr.key].map((x, i) => (x.sinkTrue / base[i].sinkTrue - 1) * 100)
    const moved = vr.place !== BACK
    say(`| ${vr.name} | ${MAIN.map((it) => cell(delta(vr.key, it), it)).join(' | ')} | ${moved ? `${sg(mean(bt), 1)} ± ${fx(sd(bt), 1)}%` : '（同じ）'} | ${moved ? `${sg(mean(stt), 1)} ± ${fx(sd(stt), 1)}%` : '（同じ）'} |`)
  }
  say()
  {
    const g = (get: (t: TrialOut) => number) => fx(med(trials.map(get)), 0)
    say(`- 印の並び（人の真ん中。腰の後ろ＝左右の PSIS の真ん中から、走っている間の平均の向きで）：左右の PSIS の間は ${g((t) => t.geo.psis)}cm。骨盤の前（ASIS の真ん中）は 前へ ${g((t) => t.geo.frontX)}cm・上へ ${g((t) => t.geo.frontZ)}cm（負は下）。` +
      `腸骨稜は 横へ ${g((t) => t.geo.sideY)}cm・前へ ${g((t) => t.geo.sideX)}cm・上へ ${g((t) => t.geo.sideZ)}cm。「右後ろ・左後ろ」は、その PSIS と腸骨稜の真ん中`)
  }
  say(`- 雑音も時刻のばらつきもなしで、向きだけ変えたとき（秒速3.5m の ${trials.filter((t) => t.speed === '35').length} 本、乱数の向きと逆さ）：どの項目も、値の差は割合でいちばん大きくて ${(Math.max(...exact) * 100).toExponential(1)}%。` +
    'かたく付いたまま向きだけがちがっても、測った値は変わらない（上下と前後を値そのものから決めているため）。上の表の「向きだけ」の変化は、雑音の出方がちがうぶん')
  say('- 実機では、スマホの上向きが 5〜15° 動いた間に上下動が 4.6cm と 7.2cm にちがった（2026-10-19。params.ts の PHONE.upShiftDeg の説明）。かたく付いたままの向き・数 cm のずれでは、上の表のとおり、この大きさにはならない。' +
    '実機のちがいは、ベルトの中でスマホが体に対して動いた・付いている場所が大きく変わった、のどちらかで、この実験には入っていない（未確認）')
  // 付け直しのずれ：数 cm・±20° の付け方（small）と基本の、同じ走りの中でのばらつき
  say()
  say('付け直しのずれと、見たい変化の大きさを並べる。付け直しのずれ＝基本と「数 cm・±20°」の付け方（向き4つ・位置5つ）の10通りの、同じ走りの中でのばらつき（標準偏差）の真ん中。' +
    '別の場所＝右後ろ・左後ろ・横・前に付けたときの、基本からの変化の大きさ（絶対値）の真ん中。' +
    '速さを1段＝同じ人がとなりの速さに上げたときの、測った値の変化の大きさの真ん中。人どうしの差＝秒速3.5m での、測った値の人どうしのばらつき。アプリの線＝声をかける線（走り始めの自分からの変化。ピッチ以外は仮の値で、声にしていない）。')
  say()
  say('| 項目 | 付け直しのずれ（数 cm・±20°） | 別の場所に付けた | 雑音だけ | 速さを1段上げたときの変化 | 人どうしの差（秒速3.5m） | アプリの線 |')
  say('|---|---|---|---|---|---|---|')
  const small = VARIANTS.filter((v) => v.small).map((v) => v.key)
  const far = VARIANTS.filter((v) => v.group === '別の場所').map((v) => v.key)
  const LINE: Record<string, string> = { cadence: `${PHONE_LIMITS.cadence.cue}% 下がる`, duty: `+${PHONE_LIMITS.contact.cue}%`, bounce: `+${PHONE_LIMITS.bounce.cue}%`, braking: `+${PHONE_LIMITS.braking.cue} m/s`, sink: '（線なし。記録だけ）' }
  const remount: Record<string, number> = {}
  for (const it of MAIN) {
    const u = it.pct ? '%' : ` ${it.unit}`
    const d = it.pct ? 1 : it.d
    const spread = base.map((b, i) => {
      const xs = [b.est[it.key], ...small.map((k) => vars[k][i].est[it.key])].filter(Number.isFinite)
      return it.pct ? (sd(xs) / mean(xs)) * 100 : sd(xs)
    })
    remount[it.key] = med(spread)
    const farAbs = far.flatMap((k) => delta(k, it).map(Math.abs))
    const noiseOnly = base.map((b, i) => {
      const xs = [b.est[it.key], vars.seed1[i].est[it.key], vars.seed2[i].est[it.key]]
      return it.pct ? (sd(xs) / mean(xs)) * 100 : sd(xs)
    })
    const sp35 = trials.filter((t) => t.speed === '35').map((t) => t.a.est[it.key]).filter(Number.isFinite)
    say(`| ${it.name.replace(/（.*/, '')} | ${fx(med(spread), d)}${u}（上から1割 ${fx(q(spread, 0.9), d)}） | ${fx(med(farAbs), d)}${u}（上から1割 ${fx(q(farAbs, 0.9), d)}） | ${fx(med(noiseOnly), d)}${u} | ${fx(med(chg[it.key].dE.map(Math.abs)), d)}${u} | ${fx(it.pct ? (sd(sp35) / mean(sp35)) * 100 : sd(sp35), d)}${u} | ${LINE[it.key] ?? '-'} |`)
  }
  say()

  // ⑤ 作り方を変える
  say('## ⑤ 仮想の値の作り方を変えたとき・アプリの数え方そのものの誤差')
  say()
  say('基本の付け方のまま、微分の前のフィルタと雑音を変えて ②③ をやり直した。項目ごとに「かたより（全部の走りの平均）／人どうしの相関（3つの速さの平均）／速さを1段上げたときに向きが合った割合」。')
  say()
  say(`| 作り方 | ${MAIN.map((i) => i.name.replace(/（.*/, '')).join(' | ')} |`)
  say(`|---|${MAIN.map(() => '---').join('|')}|`)
  const line = (rows: { subj: number; speed: string; a: Agg }[], it: Item) => {
    const ok = rows.filter((x) => Number.isFinite(x.a.est[it.key]))
    const bias = mean(ok.map((x) => x.a.est[it.key] - x.a.tru[it.key]))
    const r = mean(SPEEDS.map((sp) => {
      const s = ok.filter((x) => x.speed === sp)
      return corr(s.map((x) => x.a.tru[it.key]), s.map((x) => x.a.est[it.key]))
    }))
    const flat = rows.map((x) => ({ subj: x.subj, speed: x.speed, est: x.a.est, tru: x.a.tru }))
    const a = change(flat, it, '25', '35')
    const b = change(flat, it, '35', '45')
    return `${sg(bias, it.d)} ／ ${fx(r, 2)} ／ ${fx(dir([...a.dT, ...b.dT], [...a.dE, ...b.dE]) * 100, 0)}%`
  }
  say(`| **この実験の作り方**（フィルタ ${CUT}Hz・実機なみの雑音） | ${MAIN.map((it) => line(trials, it)).join(' | ')} |`)
  for (const s of SETTINGS) say(`| ${s.name} | ${MAIN.map((it) => line(sets[s.key], it)).join(' | ')} |`)
  say()
  say('### 床反力そのもの（体の重心の加速度）をアプリに通したとき')
  say()
  say('腰の印ではなく、床反力 ÷ 体の重さ（＝重心の、重力を含む加速度）を、回らないスマホの値としてアプリに通した。腰という場所のせい（骨盤が重心とちがう動きをする・回る）を除いた、' +
    'アプリの数え方そのもの（毎秒50回への並べ直し・1歩の切れ目・1歩ずつの積分）の誤差にあたる。正解は ② と同じ（上下動・沈み込みは、重心ではなく腰の印の値なので比べない）。')
  say()
  say('| 測った値 | かたより | 誤差 | 人どうしの相関（秒速 2.5 / 3.5 / 4.5m） | 速さを1段上げたときに向きが合った |')
  say('|---|---|---|---|---|')
  for (const it of ITEMS.filter((i) => ['cadence', 'eff', 'eff5', 'duty', 'braking'].includes(i.key))) {
    const ok = com.filter((x) => Number.isFinite(x.a.est[it.key]))
    const d = ok.map((x) => x.a.est[it.key] - x.a.tru[it.key])
    const rs = SPEEDS.map((sp) => {
      const s = ok.filter((x) => x.speed === sp)
      return corr(s.map((x) => x.a.tru[it.key]), s.map((x) => x.a.est[it.key]))
    })
    const flat = com.map((x) => ({ subj: x.subj, speed: x.speed, est: x.a.est, tru: x.a.tru }))
    const a = change(flat, it, '25', '35')
    const b = change(flat, it, '35', '45')
    say(`| ${it.name.replace('。ジャイロで向きを直した値', '')} | ${sg(mean(d), it.d)}${it.unit ? ` ${it.unit}` : ''}（${sg((mean(d) / mean(ok.map((x) => x.a.tru[it.key]))) * 100, 0)}%） | ${fx(rms(d), it.d)} | ${rs.map((r) => fx(r, 2)).join(' / ')} | ${fx(dir([...a.dT, ...b.dT], [...a.dE, ...b.dE]) * 100, 0)}% |`)
  }
  say()

  return { trials, stat, chg, remount }
}

// ---- ⑥ 実機の記録と並べる ----

interface RealOut {
  name: string
  rows: Record<string, number[]>
  noise: string
  bands: { v: number[]; h: number[] }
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
      // 印のない前の記録（2026-12-07 より前）は、ウェブの道で角速度の並びが違い、iOS のウェブは加速度の符号が逆（currentPhoneLog が直す）
      const log = currentPhoneLog({ ...file, rows: file.rows, columns: file.columns })
      const all = log.rows
      const toM = (r: (number | null)[]): PhoneMeasure => (r[5] === null ? { t: r[0]!, ax: r[2]!, ay: r[3]!, az: r[4]! } : { t: r[0]!, ax: r[2]!, ay: r[3]!, az: r[4]!, gx: r[5]!, gy: r[6]!, gz: r[7]! })
      const ms = all.filter((r) => r[1]! >= sec.start + 60000 && r[1]! <= sec.end).map(toM)
      if (ms.length < 60 * 60) continue
      const wins = windowsOf(ms, null, null)
      const rows: Record<string, number[]> = {}
      const put = (k: string, f: (w: Win) => number | null | undefined) => (rows[k] = wins.map(f).filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x)))
      for (const k of Object.keys(estOf) as EKey[]) put(k, estOf[k])
      put('accRms', (w) => w.e?.accRms)
      put('peakG', (w) => w.peakG)
      put('minG', (w) => w.minG)
      put('gyroRms', (w) => w.gyroRms)
      put('regularity', (w) => w.e?.regularity)
      put('apRegularity', (w) => w.e?.apRegularity)
      put('ratioV', (w) => w.e?.ratioV)
      put('ratioAP', (w) => w.e?.ratioAP)
      put('ratioML', (w) => w.e?.ratioML)
      // 立っているいちばん静かな5秒の雑音（となり合うコマの差 ÷ √2）と、コマの間隔のばらつき
      let best: { s: number; a: number } | null = null
      const W = 300
      for (let s = 0; s + W < all.length; s += 30) {
        if (all[s + W - 1][0]! - all[s][0]! > 6) continue
        const dif = (k: number) => {
          const d: number[] = []
          for (let i = s + 1; i < s + W; i++) d.push(all[i][k]! - all[i - 1][k]!)
          return sd(d) / Math.SQRT2
        }
        const a = Math.hypot(dif(2), dif(3), dif(4))
        if (!best || a < best.a) best = { s, a }
      }
      let noise = ''
      if (best) {
        const seg = all.slice(best.s, best.s + W)
        const dif = (k: number) => sd(seg.slice(1).map((r, i) => r[k]! - seg[i][k]!)) / Math.SQRT2
        const dts = all.slice(1).map((r, i) => (r[0]! - all[i][0]!) * 1000).filter((x) => x < 100)
        noise = `この記録のいちばん静かな5秒（となり合うコマの差から）：加速度 ${[2, 3, 4].map((k) => fx(dif(k), 3)).join('・')} m/s²` +
          (seg[0][5] !== null ? `、角速度（端末の x・y・z 軸まわり${log.motionFrom && log.motionFrom !== 'native' ? '。前の読みの記録なので、axes.ts の currentPhoneLog で並びと符号をそろえた' : ''}） ${[5, 6, 7].map((k) => fx(dif(k), 4)).join('・')} rad/s（その5秒の平均 ${[5, 6, 7].map((k) => sg(mean(seg.map((r) => r[k]!)), 4)).join('・')}）` : '') +
          `。コマの間隔：平均 ${fx(mean(dts), 2)}ms・ばらつき ${fx(sd(dts), 2)}ms（となり合う差。1コマの時刻のばらつきにすると ÷ √2 で ${fx(sd(dts) / Math.SQRT2, 1)}ms）`
      }
      return { name: `${pf.slice(10, 23)}（${/iPhone/.test(log.device?.userAgent ?? '') ? 'iPhone' : 'スマホ'}、ベルト時速9km、最初のふつうの区間の始め60秒を除く ${wins.length} 個の窓）`, rows, noise, bands: bandRms(ms) }
    }
  }
  return null
}

it('腰スマホの測り方を、研究データで確かめる', () => {
  say('# 腰スマホの測り方を、研究データで確かめる（仮想実験 sim/phone.sim.ts）')
  say()
  say('研究データ（RBDS：Fukuchi 2017、トレッドミル）の骨盤の印から「腰に付けたスマホが出すはずの値」を作り、アプリのコードそのもの（signal.ts の estimate、sink.ts の hipSink）に通して、' +
    '床反力と印から出した正解と比べた。線を決めるためではなく、いまの測り方がどれだけ本当の値に合っているかを知るためのもの。作り方と正解の決め方は sim/phone-data.ts の先頭。')
  say()
  const head = lines.length
  checkPart()
  const r = rbdsPart()
  const real = realPart()

  say('## ⑥ 実機の記録と並べる（仮想の値は、実機に近い大きさか）')
  say()
  if (!real) say('（RFC_RUNS_DIR に、ベルト時速9km のふつうの区間がある腰のスマホの記録がないので飛ばした）')
  else if (!r) say('（RBDS_DIR がないので飛ばした）')
  else {
    say(`実機：${real.name}。本人1人。仮想：同じ速さ（秒速2.5m）の ${r.trials.filter((t) => t.speed === '25').length} 人。どちらも同じ道（直近 ${PHONE.window} 秒の窓 → estimate・hipSink）に通した。` +
      '人がちがうので値そのものは合わなくてよい。仮想の人たちの幅から外れる行は、人のちがい・付けた場所のちがい（ポーチを腰のどこに付けたかは記録にない）・' +
      '印から作った値に入っていないもの（ベルトの中の揺れ・衝撃）のどれかで、この1本だけでは分けられない。')
    say()
    say('| 値 | 実機 真ん中（5〜95%） | 仮想 人の真ん中（いちばん小さい〜大きい） |')
    say('|---|---|---|')
    const t25 = r.trials.filter((t) => t.speed === '25')
    const outside: string[] = []
    const row = (label: string, k: string, d: number, all: number[]) => {
      const vs = all.filter(Number.isFinite)
      const m = med(real.rows[k])
      if (m < Math.min(...vs) || m > Math.max(...vs)) outside.push(`${label.replace(/（.*/, '')}（実機 ${fx(m, d)}、仮想 ${fx(Math.min(...vs), d)}〜${fx(Math.max(...vs), d)}）`)
      say(`| ${label} | ${fx(m, d)}（${fx(q(real.rows[k], 0.05), d)}〜${fx(q(real.rows[k], 0.95), d)}） | ${fx(med(vs), d)}（${fx(Math.min(...vs), d)}〜${fx(Math.max(...vs), d)}） |`)
    }
    for (const it of ITEMS.filter((i) => i.key !== 'dutyTrue')) row(`${it.name}${it.unit ? `（${it.unit}）` : ''}`, it.e, it.d, t25.map((t) => t.a.est[it.key]))
    row('上下の加速度のばらつき（accRms、m/s²）', 'accRms', 2, t25.map((t) => t.accRms))
    row('上下の加速度のいちばん大きい値（重力を含む、g）', 'peakG', 2, t25.map((t) => t.peakG))
    row('上下の加速度のいちばん小さい値（重力を含む、g。0 が自由落下）', 'minG', 2, t25.map((t) => t.minG))
    row('角速度の大きさ（二乗平均、rad/s）', 'gyroRms', 2, t25.map((t) => t.gyroRms))
    row('上下の、1歩ずらした自己相関（regularity）', 'regularity', 2, t25.map((t) => t.regularity))
    row('前後の、1歩ずらした自己相関（apRegularity）', 'apRegularity', 2, t25.map((t) => t.apRegularity))
    row('揺れの割合 上下（ratioV）', 'ratioV', 2, t25.map((t) => t.ratioV))
    row('揺れの割合 前後（ratioAP）', 'ratioAP', 2, t25.map((t) => t.ratioAP))
    row('揺れの割合 左右（ratioML）', 'ratioML', 2, t25.map((t) => t.ratioML))
    say()
    say(`- 実機の真ん中が、仮想の ${t25.length} 人の幅の外にあった行：${outside.length ? outside.join('、') : 'なし'}`)
    if (real.noise) say(`- 雑音の根拠：${real.noise}。この実験で足した雑音は 加速度 ${NOISE.accNoise} m/s²・角速度 ${NOISE.gyroNoise} rad/s（一定のずれ ${NOISE.gyroBias}）・時刻 ${(NOISE.jitter! * 1000).toFixed(1)}ms`)
    say()
    say(`帯（Hz）ごとの加速度の大きさ（二乗平均、m/s²。毎秒60回に並べ直して8秒ずつ）。仮想は、この実験のフィルタ（${CUT}Hz）と、広いフィルタ（30Hz。印の雑音も多く入る）の2通り。` +
      `実機の上下は、8〜12Hz の ${fx(real.bands.v[2], 2)} から 12〜16Hz で ${fx(real.bands.v[3], 2)} に下がる（フィルタを ${CUT}Hz にした理由の1つ）。水平は、前後と左右を合わせたもの。`)
    say()
    say(`| 向き | 値 | ${BANDS.map((b) => `${b[0]}〜${b[1]}Hz`).join(' | ')} |`)
    say(`|---|---|${BANDS.map(() => '---').join('|')}|`)
    const bs = t25.map((t) => t.bands).filter((b): b is NonNullable<TrialOut['bands']> => !!b)
    const vcell = (get: (b: NonNullable<TrialOut['bands']>) => number[]) => BANDS.map((_, i) => `${fx(med(bs.map((b) => get(b)[i])), 2)}（${fx(Math.min(...bs.map((b) => get(b)[i])), 2)}〜${fx(Math.max(...bs.map((b) => get(b)[i])), 2)}）`).join(' | ')
    say(`| 上下 | 実機 | ${real.bands.v.map((x) => fx(x, 2)).join(' | ')} |`)
    say(`| 上下 | 仮想 ${CUT}Hz 人の真ん中（小〜大） | ${vcell((b) => b.v15)} |`)
    say(`| 上下 | 仮想 30Hz | ${vcell((b) => b.v30)} |`)
    say(`| 水平 | 実機 | ${real.bands.h.map((x) => fx(x, 2)).join(' | ')} |`)
    say(`| 水平 | 仮想 ${CUT}Hz 人の真ん中（小〜大） | ${vcell((b) => b.h15)} |`)
    say(`| 水平 | 仮想 30Hz | ${vcell((b) => b.h30)} |`)
  }
  say()

  say('## ⑦ 限界（この実験で分からないこと）')
  say()
  say('- 印から作った値なので、ベルトやポーチの中でのスマホの揺れ・ずれ、着地の衝撃の細かい揺れ（15Hz より上はフィルタで落としている）は入っていない。実機ではこれより悪くなる側（⑥ で実機と並べた）。' +
    '腰の後ろの印（PSIS）は皮膚の上なので、皮膚の揺れは少し入っている')
  say('- 骨盤を硬い塊とみなして向きを出している（印どうしは数 mm ずれる）。角速度と、位置をずらしたときの値は、その分あいまい')
  say('- トレッドミルだけ、各30秒、速さは3つ（時速 9・12.6・16.2km）。外・坂・曲がる道・風はない。走る人は速めの市民ランナー（10km をキロ5分より速く走る人）で、初心者はいない')
  say('- わざと崩した走り（腰を落とす・弾む・足を前に出しすぎる）や疲れた走りは入っていない。③ の「同じ人の中の変化」は速さを変えたときの変化で、同じ速さの中でフォームが変わったときに値が正しく動くかは、この実験では分からない')
  say('- 付け方のずらし方は、かたく付いたまま向き・位置がちがう形だけ。走っている間にベルトの中で動く・ゆるい、は入っていない（④ の値は、付け直しのずれの小さい側の見積もり）')
  say('- 上下動・沈み込みの正解は、スマホを付けた点の印の高さ（位置を2回微分して作った加速度を、アプリが2回積分して戻す形）。積分のしかた・1歩の切り方・上向きの見立ての誤差は見られるが、' +
    '本物の加速度計の誤差（温度・感度のずれ）は入らない。ピッチ・接地・ブレーキの正解は床反力で、印とは別に測ったもの')
  say('- 床反力の接地の線は 50N（sim/rbds.ts と同じ。論文は 20N）。有効接地時間は接地の中で体重を上回る時間で、線の取り方によらない')
  say('- 「腰の点の前後の動きは重心の約3倍で、ブレーキとは別もの」は、このデータの28人での結果。反対に見える材料：Napier 2020（J Biomech 108:109886。要旨だけで確かめた）は、' +
    '仙骨の印1つの軌跡が全身の重心の軌跡と、上下（ICC 0.98）・前後（ICC 0.83）で合うとしている（女性の市民ランナー71人、トレッドミル）。比べ方がちがう（あちらは軌跡の形の一致、こちらは振れ幅の大きさと人どうしの大小）が、くい違いの理由は確かめていない。' +
    '実機（本人1人、⑥）のブレーキの値は、仮想の28人のどの人よりも小さく、印（仙骨の皮膚の上）とポーチの中のスマホで前後の動きがちがう見込みもある（未確認）')
  say('- 雑音は実機1台（iPhone）の立っているときの値から置いた。機種の差（Android は値が 0.1 m/s² きざみになる機種がある）は見ていない')
  say()

  // まとめの表を、説明のすぐ下に入れる
  if (r) {
    const sum: string[] = []
    sum.push('## まとめ（項目ごと）')
    sum.push('')
    sum.push('くわしい表は ②〜④。かたより＝測った値 − 正解（全部の走りの平均）。人どうしの相関＝同じ速さの中で、正解が大きい人ほど測った値も大きいか。向きが合った＝同じ人がとなりの速さに上げたとき、正解と同じ向きに動いた組の割合。' +
      '同じ速さの中の相関＝1本（30秒）の中の、1秒ごとの自然な揺れを追えているか（正解の揺れが小さいと下がる）。付け直しのずれ＝向き ±20°・位置 数 cm の付け方での、同じ走りの値のばらつき（かたく付いたままの場合）。')
    sum.push('')
    sum.push('| 測った値 | かたより | 誤差（二乗平均） | 人どうしの相関（秒速 2.5 / 3.5 / 4.5m） | 速さを1段上げたとき：向きが合った | 変化どうしの相関 | 傾き | 同じ速さの中の1秒ごとの揺れとの相関（真ん中） | 1秒ごとのふらつき | 付け直しのずれ |')
    sum.push('|---|---|---|---|---|---|---|---|---|---|')
    for (const it of ITEMS) {
      const s = r.stat[it.key]
      const c = r.chg[it.key]
      const u = it.unit ? ` ${it.unit}` : ''
      const rm = r.remount[it.key]
      sum.push(`| ${it.name}${it.key === 'dutyTrue' ? '／本当の接地の割合' : ''} | ${sg(s.bias, it.d)}${u}（${sg(s.biasPct, 0)}%） | ${fx(s.rmse, it.d)} | ${s.r.map((x) => fx(x, 2)).join(' / ')} | ${fx(c.dir * 100, 0)}% | ${fx(c.r, 2)} | ${fx(c.slope, 2)} | ${fx(med(r.trials.map((t) => t.track[it.key]?.r ?? NaN)), 2)} | ${fx(s.noise, it.d)} | ${rm === undefined ? '-' : `${fx(rm, it.pct ? 1 : it.d)}${it.pct ? '%' : u}`} |`)
    }
    sum.push('')
    sum.push(`腰の沈み込みの着地の決め方（SINK.landFrac）は ${SINK.landFrac}。`)
    sum.push('')
    lines.splice(head, 0, ...sum)
  }
  console.log(lines.join('\n'))
  if (DUMP && r)
    writeFileSync(DUMP, JSON.stringify(r.trials.map((t) => ({
      id: t.id, speed: t.speed, est: t.a.est, tru: t.a.tru, noise: t.a.noise,
      accRms: t.accRms, peakG: t.peakG, minG: t.minG, dip: t.dip, gyroRms: t.gyroRms, regularity: t.regularity, apRegularity: t.apRegularity, ratioV: t.ratioV, ratioAP: t.ratioAP, ratioML: t.ratioML, wave: t.wave,
    }))))
  // 研究データがない・試しの流しのときは、結果のファイルを書き換えない（SIM_OUT で置き場所を決めたときは書く）
  if ((!RBDS || MAX > 0) && !process.env.SIM_OUT) return console.log(`（${RBDS ? '試しの流し' : 'RBDS_DIR がない'}ので、${OUT} は書き換えていない）`)
  writeFileSync(OUT, lines.join('\n') + '\n')
})
