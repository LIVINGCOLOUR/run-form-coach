// 仮想実験（腰スマホは、同じ人がフォームを変えたときの変化を追えるか）
//   sim/phone.sim.ts は、人どうし・速さどうしで腰スマホの値を確かめた。そこで分からなかったのは「同じ人が、同じ速さのままフォームを変えたとき、
//   値が正しい向きに・正しい大きさで動くか」。アプリは本人の走り始めとの差で見るので、ここがいちばん大事。
//   研究データ（Van Hooren & Meijer 2024、トレッドミル、19人、印 100Hz・床反力 1000Hz）には、同じ人が同じ速さで
//   ピッチを下げる（lowfreq）・上げる（highfreq）・上体を前に倒す（trunklean）走りと、5つの速さ（秒速 2.78・3.0・3.33・4.0・5.0m）の走りがある。
//   骨盤の印（左右の ASIS・PSIS の4つ）から「腰の後ろに付けたスマホが出すはずの値」を作り（sim/phone-data.ts。作り方は sim/phone.sim.ts と同じ）、
//   アプリのコードそのもの（signal.ts の estimate、sink.ts の hipSink）に通して、条件を変えたときの変化を、床反力と印から出した正解の変化と比べる。
//   ① 使った走り（一定の速さの区間の切り出し。ピッチ・上体の条件は人によって速さが違うので、ベルトの速さが合うふつうの走りを前にする）
//   ② 項目ごと・変え方ごとの変化：向きが合った割合・変化どうしの相関・大きさ
//   ③ アプリの仮の線（接地の割合 +15%、上下動 +30%）と比べた変化の大きさ
//   ④ 腰落ち（腰の高さ）の手がかり：正解（膝の曲がり・重心の沈み・骨盤の高さ・脚のかたさ）がどう変わったかと、腰スマホで出せる値のどれが同じ人の中で追えるか
//   ⑤ 限界
//   ピッチを下げる走り（lowfreq：歩幅が大きくなり、膝が曲がって沈む）は、公開のデータの中でいちばん「腰落ち」に近い。ただし、わざと腰を落として走る
//   （膝を曲げたまま低く走る）のとは同じではない（⑤）
// 動かし方：VH_DIR=… VH_CAD_DIR=… npx vitest run --config sim/vitest.config.ts sim/phone-change.sim.ts（結果は sim/result-phone-change.md。数分）
//   VH_DIR は ~/Developer/research-data/vanhooren（Sub_XX_{278ms,3ms,333ms,4ms,5ms,trunklean}.c3d）、
//   VH_CAD_DIR は ~/Developer/research-data/vanhooren-cadence（Sub_XX_{lowfreq,highfreq}.c3d）。中身は ~/Developer/research-data/README.txt
//   試しに少ない人数で流す：PHONE_CHANGE_MAX=3（結果の置き場所は SIM_OUT で変えられる）
import { expect, it } from 'vitest'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readC3DFull } from './landing-data'
import type { V3 } from './rbds'
import { butter, deviceToBody, forcesFrom, heightOf, pelvisFromMarkers, smoothRun, stepTruths, virtualPhone, type Forces, type PelvisMarker, type PhoneOpts, type Place, type StepTruth } from './phone-data'
import { RUNNING } from '../src/core/params'
import { dutyOf } from '../src/modes/phone/analyzer'
import { PHONE, PHONE_LIMITS } from '../src/modes/phone/params'
import { estimate, isRunning, refineFreq, resample, stepCuts, stepPeriod, type PhoneMeasure, type Vec3 } from '../src/modes/phone/signal'
import { hipSink, medianOf, stepHeight } from '../src/modes/phone/sink'
import { G } from '../src/modes/phone/simulate'

const VH = process.env.VH_DIR
const VH_CAD = process.env.VH_CAD_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-phone-change.md'
const MAX = Number(process.env.PHONE_CHANGE_MAX ?? 0)

// ---- 仮想のスマホの決めごと（sim/phone.sim.ts と同じ。理由はそちらの CUT・NOISE・BASE・BACK の説明） ----
const CUT = 15 // 微分の前の低域のフィルタ（Hz）
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
const BASE = deviceToBody([90, 0, -90]) // 縦向き・画面を後ろに向けて付ける
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } } // 腰の後ろの真ん中（左右の PSIS の真ん中）
const PELVIS4: PelvisMarker[] = ['R.ASIS', 'L.ASIS', 'R.PSIS', 'L.PSIS'] // Van Hooren には腸骨稜の印がない

// ---- 走りの切り出しの決めごと ----
// どのファイルも、止まった状態から速さを上げ、決めた速さで走り（333ms は約4分、ほかは約1分）、また止まるまでが入っている（README.txt・論文）。
// ベルトの速さ（接地している足の印が後ろへ動く速さ）を1秒ごとに出し、決めた速さの区間（真ん中の値から ±3% に入っている、いちばん長い続き）を取り、
// 両端を2秒ずつ落として、最後の SPAN 秒を使う（条件どうしで長さをそろえる）
const SPAN = 60
const EDGE = 2
const BAND = 0.03
const MARGIN = 2 // フィルタの端の乱れを避けるため、印と床反力は前後に2秒ずつ長く切り、スマホの値と正解はその内側だけ使う
// 印が欠けて使えないファイル（README.txt）。どれも足か上体の印の欠けで、骨盤の印の欠けではないが、決まりどおり除く
const SKIP = new Set(['Sub_06_278ms', 'Sub_12_4ms', 'Sub_18_5ms'])

interface Cond {
  key: string
  name: string
  dir: () => string | undefined
  re: RegExp
  nominal: number | null // 決めた速さ（m/s）。lowfreq・highfreq・trunklean は人によって速さが違う（下の MATCH）
}
const CONDS: Cond[] = [
  { key: '278', name: '秒速2.78m', dir: () => VH, re: /^Sub_(\d+)_278ms\.c3d$/i, nominal: 2.78 },
  { key: '3', name: '秒速3.0m', dir: () => VH, re: /^Sub_(\d+)_3ms\.c3d$/i, nominal: 3.0 },
  { key: '333', name: '秒速3.33m（ふつう）', dir: () => VH, re: /^Sub_(\d+)_333(ms)?\.c3d$/i, nominal: 3.33 },
  { key: '4', name: '秒速4.0m', dir: () => VH, re: /^Sub_(\d+)_4ms\.c3d$/i, nominal: 4.0 },
  { key: '5', name: '秒速5.0m', dir: () => VH, re: /^Sub_(\d+)_5ms\.c3d$/i, nominal: 5.0 },
  { key: 'lowfreq', name: 'ピッチを下げる', dir: () => VH_CAD, re: /^Sub_(\d+)_lowfreq\.c3d$/i, nominal: null },
  { key: 'highfreq', name: 'ピッチを上げる', dir: () => VH_CAD, re: /^Sub_(\d+)_highfreq\.c3d$/i, nominal: null },
  { key: 'trunklean', name: '上体を前に倒す', dir: () => VH, re: /^Sub_(\d+)_trunklean\.c3d$/i, nominal: null },
]
const SPEED_KEYS = ['278', '3', '333', '4', '5']
// ピッチを下げる・上げる・上体を倒す走りは、人によって決めた速さが違う（ベルトの速さで見ると、秒速3.33m の人のほかに、2.78m・3.0m の人がいる）。
// そこで、前（ふつうの走り）には、同じ人の5つの速さの走りのうち、ベルトの速さがいちばん近いものを使う。MATCH より離れていたら比べない
const MATCH = 0.04
// 比べる変え方（前 → 後）。a が 'match' なら、上の決まりで選んだ、同じ速さのふつうの走り
const PAIRS: { a: string; b: string; name: string; same: boolean }[] = [
  { a: 'match', b: 'lowfreq', name: 'ピッチを下げる（同じ速さ）', same: true },
  { a: 'match', b: 'highfreq', name: 'ピッチを上げる（同じ速さ）', same: true },
  { a: 'match', b: 'trunklean', name: '上体を前に倒す（同じ速さ）', same: true },
  { a: '278', b: '3', name: '速さ 2.78 → 3.0', same: false },
  { a: '3', b: '333', name: '速さ 3.0 → 3.33', same: false },
  { a: '333', b: '4', name: '速さ 3.33 → 4.0', same: false },
  { a: '4', b: '5', name: '速さ 4.0 → 5.0', same: false },
]

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
const sd = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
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
  return x.length >= 3 ? s / Math.sqrt(sx * sy) : NaN
}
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
const pc = (k: number, n: number) => (n ? `${Math.round((100 * k) / n)}%（${k}/${n}）` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

// ---- 1本を読む ----

const VHM = ['RASIS', 'LASIS', 'RPSIS', 'LPSIS', 'RLEK', 'LLEK', 'RLM', 'LLM', 'RHEE', 'LHEE', 'RMT2', 'LMT2']
const FORCE_CH = ['Force.Fx1', 'Force.Fy1', 'Force.Fz1', 'Force.Fx2', 'Force.Fy2', 'Force.Fz2']
// ファイルの座標（Z 上、−Y 前、−X 右、mm）→ RBDS の座標（X 前・Y 上・Z 右、mm。phone-data.ts の pelvisFromMarkers が受け取る形）
const toRbds = (p: V3): V3 => [-p[1], p[2], -p[0]]
const okV = (p: V3 | undefined) => !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sc = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const norm = (a: V3): V3 => sc(a, 1 / Math.hypot(a[0], a[1], a[2]))
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

// 1歩の正解（phone-data.ts の stepTruths に足すもの）
interface StepPlus extends StepTruth {
  side: 'R' | 'L'
  kneeLand: number // 着地のときの膝の曲がり（度、まっすぐで 0）
  kneeMax: number // 接地中のいちばん大きい膝の曲がり（度）
  kneeGive: number // 着地から接地中のいちばん大きいところまでの、膝の曲がりの増え（度）
  pelvisMid: number // 接地中の、骨盤（左右の股関節の真ん中）のいちばん低い高さ（cm。床から）
  comDrop: number // 重心の沈み（cm）：着地から接地中のいちばん低いところまで。床反力を1歩ずつ2回積分（sink.ts の stepHeight と同じ積分）
  comBounce: number // 重心の上下動（cm）：同じ高さの波の、1歩の中の振れ幅
  fmax: number // 上下の力の山 ÷ 体の重さ（m/s²、重力を含む）
  kTrue: number // 脚のかたさ（上下）＝ fmax ÷ 重心の沈み（1/s²。Morin 2005 の上下のかたさを体の重さで割ったもの）
}

interface Trial {
  subj: number
  cond: string
  file: string
  belt: number // ベルトの速さ（m/s、使った区間の真ん中）
  plateauSec: number // 決めた速さの区間の長さ（秒、両端を落とす前）
  steps: StepPlus[]
  ms: PhoneMeasure[]
  t0: number // スマホの値と正解を使う区間（秒。切った印の始まりから）
  t1: number
  pelvisMissing: number // 骨盤の印の欠け（コマ、4つの合計）
  flipped: boolean
}

function loadTrial(path: string, subj: number, cond: string, file: string): Trial | string {
  const c = readC3DFull(path, VHM, FORCE_CH)
  const M: Record<string, V3[]> = {}
  for (const n of VHM) {
    const p = c.point(n)
    if (!p) return `${n} がない`
    M[n] = p.map(toRbds)
  }
  const fps = c.rate
  const per = Math.round(c.analogRate / fps)
  // ベルトの速さ：1秒ごとに、床に近い（低いほうから 25mm 以内の）足の印が後ろへ動く速さの真ん中
  const feet = ['RHEE', 'LHEE', 'RMT2', 'LMT2']
  const hs = feet.flatMap((n) => M[n].map((p) => p[1])).filter(Number.isFinite).sort((a, b) => a - b)
  const floor = hs[Math.floor(hs.length * 0.02)]
  const secs = Math.floor(c.frames / fps)
  const belt: number[] = []
  for (let s = 0; s < secs; s++) {
    const v: number[] = []
    for (let f = s * fps + 1; f < Math.min(c.frames - 1, (s + 1) * fps); f++)
      for (const n of feet) {
        const a = M[n][f - 1]
        const b = M[n][f + 1]
        if (okV(a) && okV(b) && M[n][f][1] - floor < 25) v.push(((a[0] - b[0]) / 1000) * (fps / 2))
      }
    belt.push(v.length >= 10 ? medianOf(v) : NaN)
  }
  // 1秒ごとの値は、足の印の雑音と接地の数で揺れるので、前後2秒（5秒）の真ん中でならしてから区間を決める
  const beltS = belt.map((_, s) => medianOf(belt.slice(Math.max(0, s - 2), s + 3)))
  const top = medianOf(beltS.filter((v) => Number.isFinite(v)).sort((a, b) => b - a).slice(0, 10))
  const plateau = medianOf(beltS.filter((v) => v >= 0.9 * top))
  let best = [0, 0]
  for (let s = 0, st = -1; s <= secs; s++) {
    const ok = s < secs && Math.abs(beltS[s] - plateau) <= BAND * plateau
    if (ok && st < 0) st = s
    if (!ok && st >= 0) {
      if (s - st > best[1] - best[0]) best = [st, s]
      st = -1
    }
  }
  const plateauSec = best[1] - best[0]
  const s1 = best[1] - EDGE
  const s0 = Math.max(best[0] + EDGE, s1 - SPAN)
  if (s1 - s0 < 30) return `決めた速さの区間が ${plateauSec} 秒しかない`
  const f0 = Math.max(0, (s0 - MARGIN) * fps)
  const f1 = Math.min(c.frames, (s1 + MARGIN) * fps)
  const cut = (n: string) => M[n].slice(f0, f1)
  // 骨盤 → 仮想のスマホ
  const src: Partial<Record<PelvisMarker, V3[]>> = { 'R.ASIS': cut('RASIS'), 'L.ASIS': cut('LASIS'), 'R.PSIS': cut('RPSIS'), 'L.PSIS': cut('LPSIS') }
  const run = pelvisFromMarkers(src, fps, PELVIS4)
  const sm = smoothRun(run, CUT)
  const t0 = s0 - f0 / fps
  const t1 = s1 - f0 / fps
  const v = virtualPhone(sm, BACK, BASE, { ...NOISE, from: t0, to: t1, seed: subj * 31 + CONDS.findIndex((x) => x.key === cond) })
  // 床反力：2枚の板の合計。50Hz の低域のフィルタ（よく使われる値）でならしてから使う（1000Hz の雑音で 50N の線を何度も横切らないように）
  const a0 = f0 * per
  const a1 = f1 * per
  const ch = (n: string) => {
    const x = c.analog(n)
    if (!x) throw new Error(`${n} がない`)
    return Array.from(x.slice(a0, a1))
  }
  const sum = (p: string, q: string) => {
    const x = ch(p)
    const y = ch(q)
    return butter(x.map((v, i) => v + y[i]), c.analogRate, 50)
  }
  let fz = sum('Force.Fz1', 'Force.Fz2')
  // 上下の力は、接地中に大きいほうを正にする（板によって下向きが正のことがある）
  const big = [...fz].sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, Math.max(1, Math.floor(fz.length * 0.05)))
  if (mean(big) < 0) fz = fz.map((x) => -x)
  // 前後：Fy と Fx のうち、接地中に大きく振れるほう（sim/landing-data.ts と同じ選び方）。向きは forcesFrom が接地の前半で決める
  const fy = sum('Force.Fy1', 'Force.Fy2')
  const fxx = sum('Force.Fx1', 'Force.Fx2')
  const rmsOn = (x: number[]) => Math.sqrt(mean(x.filter((_, i) => fz[i] > 200).map((v) => v * v)))
  const [ap, ml] = rmsOn(fy) >= rmsOn(fxx) ? [fy, fxx] : [fxx, fy]
  const F: Forces = forcesFrom(fz, ap, ml, c.analogRate) // 左右（ml）は使わない
  const z = heightOf(run, BACK)
  const steps = plusSteps(stepTruths(F, z, fps), F, (n) => cut(n), fps)
  return { subj, cond, file, belt: medianOf(belt.slice(s0, s1)), plateauSec, steps, ms: v.ms, t0, t1, pelvisMissing: run.missing, flipped: F.flipped }
}

// 膝・骨盤・重心の正解を1歩ずつ足す
function plusSteps(st: StepTruth[], F: Forces, mk: (n: string) => V3[], fps: number): StepPlus[] {
  const N = mk('RASIS').length
  const m = F.bw / G
  // 股関節の中心（Bell の方法：骨盤の幅 PW に対し、両 ASIS の中点から後ろ 19%・下 30%・横 36%。sim/vanhooren.ts と同じ）
  const RA = mk('RASIS')
  const LA = mk('LASIS')
  const RP = mk('RPSIS')
  const LP = mk('LPSIS')
  const hjc = (f: number, s: 1 | -1): V3 => {
    if (![RA[f], LA[f], RP[f], LP[f]].every(okV)) return [NaN, NaN, NaN]
    const asis = sc(add(RA[f], LA[f]), 0.5)
    const psis = sc(add(RP[f], LP[f]), 0.5)
    const right = norm(sub(RA[f], LA[f]))
    let fwd = sub(asis, psis)
    fwd = norm(sub(fwd, sc(right, dot(fwd, right))))
    const up = cross(right, fwd)
    const pw = Math.hypot(...sub(RA[f], LA[f]))
    return add(add(add(asis, sc(fwd, -0.19 * pw)), sc(up, -0.3 * pw)), sc(right, 0.36 * pw * s))
  }
  const knee = { R: mk('RLEK'), L: mk('LLEK') }
  const ank = { R: mk('RLM'), L: mk('LLM') }
  const heel = { R: mk('RHEE'), L: mk('LHEE') }
  const toe = { R: mk('RMT2'), L: mk('LMT2') }
  const flex = (f: number, s: 'R' | 'L') => {
    const h = hjc(f, s === 'R' ? 1 : -1)
    const k = knee[s][f]
    const a = ank[s][f]
    if (!okV(h) || !okV(k) || !okV(a)) return NaN
    const u = norm(sub(h, k))
    const w = norm(sub(a, k))
    return 180 - (Math.acos(Math.max(-1, Math.min(1, dot(u, w)))) * 180) / Math.PI
  }
  const low = (f: number, s: 'R' | 'L') => Math.min(...[heel[s][f], toe[s][f]].filter(okV).map((p) => p[1]))
  const fr = (t: number) => Math.max(0, Math.min(N - 1, Math.round(t * fps)))
  const ar = (t: number) => Math.max(0, Math.min(F.fz.length - 1, Math.round(t * F.rate)))
  const out: StepPlus[] = []
  st.forEach((s, k) => {
    const prev = F.contacts[k - 1]
    const nextC = F.contacts[k + 1]
    const f = fr(s.on + 0.02)
    const side: 'R' | 'L' = low(f, 'R') <= low(f, 'L') ? 'R' : 'L'
    const kneeLand = flex(fr(s.on), side)
    let kneeMax = NaN
    let pelvisMid = Infinity
    for (let i = fr(s.on); i <= fr(s.off); i++) {
      const q = flex(i, side)
      if (Number.isFinite(q)) kneeMax = Number.isFinite(kneeMax) ? Math.max(kneeMax, q) : q
      const a = hjc(i, 1)
      const b = hjc(i, -1)
      if (okV(a) && okV(b)) pelvisMid = Math.min(pelvisMid, (a[1] + b[1]) / 2 / 10)
    }
    // 重心：空中の真ん中から次の空中の真ん中までを1歩として、上下の加速度（力 ÷ 体の重さ − 重力）を2回積分する
    let comDrop = NaN
    let comBounce = NaN
    let fmax = NaN
    if (prev && nextC) {
      const j0 = ar((prev.off + s.on) / 2)
      const j1 = ar((s.off + nextC.on) / 2)
      const a = F.fz.slice(j0, j1 + 1).map((x) => x / m - G)
      const h = stepHeight(a, F.rate)
      const jOn = ar(s.on) - j0
      const jOff = ar(s.off) - j0
      let lo = h[jOn]
      fmax = 0
      for (let j = jOn; j <= jOff; j++) {
        lo = Math.min(lo, h[j])
        fmax = Math.max(fmax, a[j] + G)
      }
      comDrop = (h[jOn] - lo) * 100
      comBounce = (Math.max(...h) - Math.min(...h)) * 100
    }
    out.push({
      ...s, side, kneeLand, kneeMax, kneeGive: kneeMax - kneeLand, pelvisMid: Number.isFinite(pelvisMid) ? pelvisMid : NaN,
      comDrop, comBounce, fmax, kTrue: fmax / (comDrop / 100),
    })
  })
  return out
}

// ---- アプリに通す：直近 PHONE.window 秒の値を、1秒ごとに estimate・hipSink に渡す（analyzer.ts の second と同じ） ----

// 1歩ごとの上下の加速度の山（重力を含む、m/s²）の真ん中。hipSink と同じ並べ直し・上向き・1歩の切れ目で出す（アプリにはない値。かたさの見積もりに使う）
function peakOf(ms: PhoneMeasure[]): number {
  const { t, acc } = resample(ms)
  const fs = PHONE.fs
  const g: Vec3 = [mean(acc.map((a) => a[0])), mean(acc.map((a) => a[1])), mean(acc.map((a) => a[2]))]
  const gn = Math.hypot(g[0], g[1], g[2])
  const up: Vec3 = [g[0] / gn, g[1] / gn, g[2] / gn]
  const vert = acc.map((a) => a[0] * up[0] + a[1] * up[1] + a[2] * up[2] - gn)
  const sp = stepPeriod(vert, fs)
  if (!sp) return NaN
  const f = refineFreq(t, vert, 1 / sp.period)
  const { cuts } = stepCuts(vert, fs / f)
  const peaks: number[] = []
  for (let k = 1; k + 1 < cuts.length; k++) {
    const a = Math.round((cuts[k - 1] + cuts[k]) / 2)
    const b = Math.round((cuts[k] + cuts[k + 1]) / 2)
    if (b - a < 6 || b >= vert.length) continue
    peaks.push(Math.max(...vert.slice(a, b + 1)) + gn)
  }
  return peaks.length >= 3 ? medianOf(peaks) : NaN
}

// 測った値（アプリ）と正解のキー
type Vals = Record<string, number>
interface Win {
  end: number
  app: Vals | null
  tru: Vals | null
}
function truthIn(steps: StepPlus[], t0: number, t1: number): Vals | null {
  const s = steps.filter((x) => x.on >= t0 && x.next <= t1)
  if (s.length < 3 || s.some((x) => x.step < 0.2 || x.step > 0.6)) return null
  const m = (k: keyof StepPlus) => mean(s.map((x) => x[k] as number).filter(Number.isFinite))
  const md = (k: keyof StepPlus) => medianOf(s.map((x) => x[k] as number))
  return {
    cadence: 60 / m('step'),
    eff: m('eff') * 1000,
    effDuty: mean(s.map((x) => x.eff / x.step)),
    contact: m('contact') * 1000,
    duty: mean(s.map((x) => x.contact / x.step)),
    brake: m('brake'),
    bounce: m('bounce'),
    sink: md('sink'), // アプリの沈み込みは窓の中の歩の真ん中なので、正解も真ん中
    comDrop: md('comDrop'),
    comBounce: m('comBounce'),
    fmax: m('fmax'),
    kTrue: md('kTrue'),
    kneeLand: m('kneeLand'),
    kneeMax: m('kneeMax'),
    kneeGive: m('kneeGive'),
    pelvisMid: m('pelvisMid'),
  }
}
function windowsOf(tr: Trial): Win[] {
  const ms = tr.ms
  const out: Win[] = []
  let a = 0
  let b = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a].t > PHONE.window) a++
    const buf = ms.slice(a, b)
    const est = estimate(buf)
    const e = isRunning(est, RUNNING.runSpm) ? est : null
    let app: Vals | null = null
    if (e) {
      const s = hipSink(buf)
      const peak = peakOf(buf)
      const sinkCm = s?.sinkCm ?? NaN
      app = {
        cadence: e.cadence,
        contactMs: e.contactMs,
        duty: dutyOf(e),
        bounce: e.bounceCm,
        braking: e.brakingMs,
        sink: sinkCm,
        sinkCt: s?.contactMs ?? NaN,
        sinkDuty: s ? (s.contactMs * e.cadence) / 60000 : NaN,
        peak,
        stiff: peak / (sinkCm / 100),
      }
    }
    out.push({ end, app, tru: truthIn(tr.steps, end - PHONE.window, end) })
  }
  return out
}

// 1本のまとめ：値を出せた窓の平均（測った値と正解の両方がある窓だけ）
interface Agg {
  app: Vals
  tru: Vals
  n: number
  used: number
}
function agg(ws: Win[]): Agg {
  const ok = ws.filter((w) => w.app && w.tru)
  const keys = (pick: (w: Win) => Vals) => Object.keys(ok.length ? pick(ok[0]) : {})
  const avg = (pick: (w: Win) => Vals, k: string) => mean(ok.map((w) => pick(w)[k]).filter(Number.isFinite))
  const app: Vals = {}
  const tru: Vals = {}
  for (const k of keys((w) => w.app!)) app[k] = avg((w) => w.app!, k)
  for (const k of keys((w) => w.tru!)) tru[k] = avg((w) => w.tru!, k)
  return { app, tru, n: ws.length, used: ok.length }
}

// ---- 比べる項目 ----
interface Item {
  key: string
  app: string // 測った値のキー
  tru: string // 正解のキー
  name: string
  truth: string
}
const ITEMS: Item[] = [
  { key: 'cadence', app: 'cadence', tru: 'cadence', name: 'ピッチ（cadence）', truth: '床反力の着地の間隔' },
  { key: 'eff', app: 'contactMs', tru: 'eff', name: '有効接地時間（contactMs）', truth: '上下の力が体重を上回る時間' },
  { key: 'duty', app: 'duty', tru: 'effDuty', name: '接地の割合（アプリの接地の項目。有効接地時間 ÷ 1歩の時間）', truth: '同じ決め方（力が体重を上回る時間 ÷ 1歩の時間）' },
  { key: 'dutyTrue', app: 'duty', tru: 'duty', name: '接地の割合（上と同じ測った値）', truth: '本当の接地時間（力 > 50N）÷ 1歩の時間' },
  { key: 'sinkCt', app: 'sinkCt', tru: 'contact', name: '着地から離地まで（sink.ts の sinkCt）', truth: '本当の接地時間（力 > 50N）' },
  { key: 'sinkDuty', app: 'sinkDuty', tru: 'duty', name: '着地から離地まで ÷ 1歩の時間', truth: '本当の接地時間 ÷ 1歩の時間' },
  { key: 'bounce', app: 'bounce', tru: 'bounce', name: '上下動（bounceCm）', truth: 'スマホを付けた点の高さの振れ幅（印）' },
  { key: 'bounceCom', app: 'bounce', tru: 'comBounce', name: '上下動（bounceCm）', truth: '重心の上下動（床反力を2回積分）' },
  { key: 'sink', app: 'sink', tru: 'sink', name: '腰の沈み込み（sinkCm）', truth: 'スマホを付けた点の、着地から接地中のいちばん低いところまでの下がり（印）' },
  { key: 'sinkCom', app: 'sink', tru: 'comDrop', name: '腰の沈み込み（sinkCm）', truth: '重心の沈み（着地から接地中のいちばん低いところまで、床反力）' },
  { key: 'peak', app: 'peak', tru: 'fmax', name: '上下の加速度の山（重力を含む）', truth: '上下の力の山 ÷ 体の重さ' },
  { key: 'stiff', app: 'stiff', tru: 'kTrue', name: 'かたさの見積もり（加速度の山 ÷ 沈み込み）', truth: '上下の脚のかたさ（力の山 ÷ 体の重さ ÷ 重心の沈み）' },
  { key: 'braking', app: 'braking', tru: 'brake', name: 'ブレーキ（brakingMs）', truth: '着地で落ちた速さ（前後の力の力積 ÷ 体の重さ）' },
]
const change = (a: number, b: number) => ((b - a) / a) * 100

// 同じ人の中で、条件を変えたときの変化（%）
interface PairRow {
  item: Item
  n: number
  tMean: number
  tSd: number
  aMean: number
  aSd: number
  agree: number
  agreeBig: number
  nBig: number
  r: number
  slope: number
}
function pairRows(get: (s: number) => [Agg, Agg] | null, subs: number[]): PairRow[] {
  return ITEMS.map((it) => {
    const dt: number[] = []
    const da: number[] = []
    for (const s of subs) {
      const g = get(s)
      if (!g) continue
      const [A, B] = g
      const t = change(A.tru[it.tru], B.tru[it.tru])
      const m = change(A.app[it.app], B.app[it.app])
      if (!Number.isFinite(t) || !Number.isFinite(m)) continue
      dt.push(t)
      da.push(m)
    }
    const big = dt.map((t, i) => [t, da[i]]).filter(([t]) => Math.abs(t) >= BIG)
    return {
      item: it, n: dt.length, tMean: mean(dt), tSd: sd(dt), aMean: mean(da), aSd: sd(da),
      agree: dt.filter((t, i) => Math.sign(t) === Math.sign(da[i])).length,
      agreeBig: big.filter(([t, m]) => Math.sign(t) === Math.sign(m)).length, nBig: big.length,
      r: corr(dt, da), slope: slope(dt, da),
    }
  })
}
const BIG = 5 // 「正解の変化が大きい人」の線（%）

it('腰スマホは同じ人の変化を追えるか（Van Hooren 2024）', () => {
  if (!VH || !VH_CAD) {
    console.log('VH_DIR と VH_CAD_DIR がないので飛ばす')
    return
  }
  const trials: Trial[] = []
  const skipped: string[] = []
  for (const c of CONDS) {
    const dir = c.dir()!
    for (const f of readdirSync(dir).sort()) {
      const m = c.re.exec(f)
      if (!m) continue
      const subj = Number(m[1])
      if (MAX && subj > MAX) continue
      const base = f.replace(/\.c3d$/i, '')
      if (SKIP.has(base)) {
        skipped.push(`${base}（印の欠け。README.txt）`)
        continue
      }
      const p = join(dir, f)
      if (!existsSync(p)) continue
      let tr: Trial | string
      try {
        tr = loadTrial(p, subj, c.key, base)
      } catch (e) {
        tr = (e as Error).message
      }
      if (typeof tr === 'string') skipped.push(`${base}（${tr}）`)
      else trials.push(tr)
    }
  }
  expect(trials.length).toBeGreaterThan(0)
  const by = new Map<string, Agg>()
  const wins = new Map<string, Win[]>()
  for (const tr of trials) {
    const ws = windowsOf(tr)
    wins.set(`${tr.subj}:${tr.cond}`, ws)
    by.set(`${tr.subj}:${tr.cond}`, agg(ws))
  }
  const subs = [...new Set(trials.map((t) => t.subj))].sort((a, b) => a - b)
  const trialOf = new Map(trials.map((t) => [`${t.subj}:${t.cond}`, t]))
  // 同じ速さのふつうの走り（ベルトの速さがいちばん近いもの）
  const matchOf = (s: number, cond: string): string | null => {
    const t = trialOf.get(`${s}:${cond}`)
    if (!t) return null
    let best: string | null = null
    let gap = Infinity
    for (const k of SPEED_KEYS) {
      const u = trialOf.get(`${s}:${k}`)
      if (!u) continue
      const g = Math.abs(u.belt - t.belt) / t.belt
      if (g < gap) [best, gap] = [k, g]
    }
    return gap <= MATCH ? best : null
  }
  const pairOf = (p: (typeof PAIRS)[number]) => (s: number): [Agg, Agg] | null => {
    const a = p.a === 'match' ? matchOf(s, p.b) : p.a
    const A = a ? by.get(`${s}:${a}`) : undefined
    const B = by.get(`${s}:${p.b}`)
    return A && B ? [A, B] : null
  }

  say('# 腰スマホは、同じ人がフォームを変えたときの変化を追えるか（仮想実験 sim/phone-change.sim.ts）')
  say()
  say('研究データ（Van Hooren & Meijer 2024、トレッドミル、印 100Hz・床反力 1000Hz）の骨盤の印（左右の ASIS・PSIS）から「腰の後ろに付けたスマホが出すはずの値」を作り、' +
    'アプリのコードそのもの（signal.ts の estimate、sink.ts の hipSink）に通した。同じ人が条件を変えたとき（同じ速さでピッチを下げる・上げる・上体を前に倒す、速さを1段上げる）の、' +
    '測った値の変化を、床反力と印から出した正解の変化と比べる。仮想のスマホの作り方（付け方・フィルタ・雑音）は sim/phone.sim.ts と同じ（腰の後ろの真ん中に縦向き・画面を後ろ、15Hz、毎秒60コマ）。' +
    '線を決めるためではなく、アプリが本人の走り始めとの差で見るときに、値が正しい向きに動くかを知るためのもの。')
  say()

  // ---- ① 使った走り ----
  say('## ① 使った走り')
  say()
  say(`どのファイルも、止まった状態から速さを上げ、決めた速さで走り、止まるまでが入っている。接地している足の印が後ろへ動く速さ（ベルトの速さ）を1秒ごとに出して前後2秒の真ん中でならし、` +
    `決めた速さの区間（真ん中の値から ±${BAND * 100}% に入っているいちばん長い続き）の両端を ${EDGE} 秒ずつ落とし、最後の ${SPAN} 秒を使った（条件どうしで長さをそろえる）。` +
    `アプリと同じく、直近 ${PHONE.window} 秒の値を1秒ごとに estimate・hipSink に渡し、測った値と正解（同じ窓にすっぽり入る歩）の両方がある窓の平均を、その走りの値にした。`)
  say()
  say('| 条件 | 人 | ベルトの速さ（印から、m/s） | 決めた速さの区間（秒） | 使った窓 | 正解のピッチ（歩/分） | 正解の有効接地時間（ms） | 正解の重心の沈み（cm） | 正解の膝の曲がりの山（度） |')
  say('|---|---|---|---|---|---|---|---|---|')
  for (const c of CONDS) {
    const ts = trials.filter((t) => t.cond === c.key)
    if (!ts.length) continue
    const ag = ts.map((t) => by.get(`${t.subj}:${t.cond}`)!)
    const tm = (k: string) => mean(ag.map((a) => a.tru[k]))
    say(`| ${c.name} | ${ts.length} | ${fx(mean(ts.map((t) => t.belt)), 2)}${c.nominal ? `（決めた速さ ${c.nominal}）` : ''} | ${fx(mean(ts.map((t) => t.plateauSec)), 0)}（${Math.min(...ts.map((t) => t.plateauSec))}〜${Math.max(...ts.map((t) => t.plateauSec))}） | ` +
      `${ag.reduce((s, a) => s + a.used, 0)} / ${ag.reduce((s, a) => s + a.n, 0)} | ${fx(tm('cadence'), 1)} | ${fx(tm('eff'), 0)} | ${fx(tm('comDrop'), 2)} | ${fx(tm('kneeMax'), 1)} |`)
  }
  say()
  say(`- 使わなかった走り：${skipped.length ? skipped.join('、') : 'なし'}`)
  say(`- 骨盤の印の欠け：${trials.length} 本で合わせて ${trials.reduce((s, t) => s + t.pelvisMissing, 0)} コマ（4つの印の合計。欠けは、ほかの3つの印で運んで埋める：phone-data.ts）`)
  const ratio = trials.filter((t) => CONDS.find((c) => c.key === t.cond)!.nominal).map((t) => t.belt / CONDS.find((c) => c.key === t.cond)!.nominal!)
  say(`- 印から出したベルトの速さ ÷ 決めた速さ：${fx(mean(ratio), 3)}（${fx(Math.min(...ratio), 3)}〜${fx(Math.max(...ratio), 3)}）。かかととつま先の印は、接地中も足の回りで少し前へ動くので低めに出る。比べる走りどうしで同じようにずれるので、速さを合わせるのには使える`)
  const matched = ['lowfreq', 'highfreq', 'trunklean'].map((c) => {
    const ks = subs.map((s) => (trialOf.get(`${s}:${c}`) ? (matchOf(s, c) ?? '合わない') : null)).filter((x): x is string => x !== null)
    const cnt = [...new Set(ks)].map((k) => `${k === '合わない' ? k : CONDS.find((x) => x.key === k)!.name} ${ks.filter((x) => x === k).length}人`)
    return `${CONDS.find((x) => x.key === c)!.name}：${cnt.join('・')}`
  })
  say(`- ピッチを下げる・上げる・上体を前に倒す走りは、人によって速さが違った。前（ふつうの走り）には、同じ人の5つの速さの走りのうち、ベルトの速さがいちばん近いもの（±${MATCH * 100}% 以内）を使った。${matched.join('。')}`)
  say(`- 前後の力の向きを逆にした走り：${trials.filter((t) => t.flipped).length} 本（接地の始めの3割の平均が負＝ブレーキになる向きにそろえる）`)
  say()

  // ---- ② 変化 ----
  say('## ② 同じ人が条件を変えたときの変化')
  say()
  say(`変化＝（後 − 前）÷ 前（%）。向きが合った＝測った値と正解が同じ向きに動いた人の割合。大きい変化で＝正解の変化が ${BIG}% 以上の人だけで数えた向き。` +
    `変化どうしの相関＝変化が大きい人ほど、測った値の変化も大きいか。傾き＝正解が 1% 変わったときに、測った値が何 % 変わるか（1 なら大きさも合う）。`)
  say()
  say('### まとめ（向きが合った割合 / 変化どうしの相関）')
  say()
  say(`| 測った値 → 正解 | ${PAIRS.map((p) => p.name).join(' | ')} |`)
  say(`|---|${PAIRS.map(() => '---').join('|')}|`)
  const allRows = PAIRS.map((p) => pairRows(pairOf(p), subs))
  ITEMS.forEach((it, i) => {
    say(`| ${it.name} → ${it.truth} | ${allRows.map((rows) => {
      const r = rows[i]
      return r.n ? `${Math.round((100 * r.agree) / r.n)}% / ${fx(r.r, 2)}` : '-'
    }).join(' | ')} |`)
  })
  say()
  PAIRS.forEach((p, pi) => {
    say(`### ${p.name}`)
    say()
    say('| 測った値 | 正解 | 人 | 正解の変化 平均 ± ばらつき | 測った値の変化 | 向きが合った | 大きい変化で | 変化どうしの相関 | 傾き |')
    say('|---|---|---|---|---|---|---|---|---|')
    for (const r of allRows[pi])
      say(`| ${r.item.name} | ${r.item.truth} | ${r.n} | ${sg(r.tMean, 1)}% ± ${fx(r.tSd, 1)} | ${sg(r.aMean, 1)}% ± ${fx(r.aSd, 1)} | ${pc(r.agree, r.n)} | ${pc(r.agreeBig, r.nBig)} | ${fx(r.r, 2)} | ${fx(r.slope, 2)} |`)
    say()
  })

  // 同じ走りの中の揺れ（ふつうの走りの、前半 30 秒と後半 30 秒の差）
  say('### 同じ走りの中の揺れ（くらべの物差し）')
  say()
  say('ふつうの走り（秒速3.33m）の、使った60秒の前半と後半の差（%）。何も変えていなくても、この大きさの差は出る。変え方の変化がこれより小さいと、向きが合ったかどうかに意味はない。')
  say()
  say('| 測った値 | 正解 | 人 | 正解の前半→後半の差（ばらつき） | 測った値の前半→後半の差（ばらつき） |')
  say('|---|---|---|---|---|')
  for (const it of ITEMS) {
    const dt: number[] = []
    const da: number[] = []
    for (const s of subs) {
      const ws = wins.get(`${s}:333`)
      if (!ws) continue
      const h = Math.floor(ws.length / 2)
      const A = agg(ws.slice(0, h))
      const B = agg(ws.slice(h))
      const t = change(A.tru[it.tru], B.tru[it.tru])
      const m = change(A.app[it.app], B.app[it.app])
      if (Number.isFinite(t) && Number.isFinite(m)) {
        dt.push(t)
        da.push(m)
      }
    }
    say(`| ${it.name} | ${it.truth} | ${dt.length} | ${fx(sd(dt), 1)}% | ${fx(sd(da), 1)}% |`)
  }
  say()

  // ---- ③ 線との比べ ----
  say('## ③ アプリの仮の線と比べた変化の大きさ')
  say()
  say(`アプリは、接地の割合（有効接地時間 ÷ 1歩の時間）が走り始めから +${PHONE_LIMITS.contact.cue}%、上下動が +${PHONE_LIMITS.bounce.cue}% 増えたら線を越えたとする（声にはしていない。仮の値）。` +
    '同じ人が条件を変えたときに、測った値がその線を越えた人数と、正解がその線を越えた人数。ピッチは、下がりが 5% 以上（声の線）になった人数。')
  say()
  say(`| 変え方 | 人 | ピッチ：測った値が −${PHONE_LIMITS.cadence.cue}% 以下 / 正解 | 接地の割合：測った値の変化 | 測った値が +${PHONE_LIMITS.contact.cue}% 以上 / 正解 | 上下動：測った値の変化 | 測った値が +${PHONE_LIMITS.bounce.cue}% 以上 / 正解（付けた点） |`)
  say('|---|---|---|---|---|---|---|')
  for (const p of PAIRS) {
    const get = pairOf(p)
    const ch = (s: number, side: 'app' | 'tru', k: string) => {
      const g = get(s)
      return g ? change(g[0][side][k], g[1][side][k]) : NaN
    }
    const ss = subs.filter((s) => get(s))
    const cnt = (f: (s: number) => boolean) => ss.filter(f).length
    const dDuty = ss.map((s) => ch(s, 'app', 'duty'))
    const dB = ss.map((s) => ch(s, 'app', 'bounce'))
    say(`| ${p.name} | ${ss.length} | ${cnt((s) => ch(s, 'app', 'cadence') <= -PHONE_LIMITS.cadence.cue)} / ${cnt((s) => ch(s, 'tru', 'cadence') <= -PHONE_LIMITS.cadence.cue)} | ` +
      `${sg(mean(dDuty), 1)}%（${sg(Math.min(...dDuty), 1)}〜${sg(Math.max(...dDuty), 1)}） | ${cnt((s) => ch(s, 'app', 'duty') >= PHONE_LIMITS.contact.cue)} / ${cnt((s) => ch(s, 'tru', 'effDuty') >= PHONE_LIMITS.contact.cue)} | ` +
      `${sg(mean(dB), 1)}%（${sg(Math.min(...dB), 1)}〜${sg(Math.max(...dB), 1)}） | ${cnt((s) => ch(s, 'app', 'bounce') >= PHONE_LIMITS.bounce.cue)} / ${cnt((s) => ch(s, 'tru', 'bounce') >= PHONE_LIMITS.bounce.cue)} |`)
  }
  say()

  // ---- ④ 腰落ちの手がかり ----
  say('## ④ 腰落ち（腰の高さ）の手がかり')
  say()
  say('### 正解はどう変わったか')
  say()
  say('膝の曲がり＝股関節の中心（Bell の方法で骨盤の印から）・膝の外側・くるぶしの外側の印の角度（まっすぐで 0°）。接地している脚（着地のときに低いほうの足）で見る。' +
    '骨盤の高さ＝接地中の左右の股関節の真ん中のいちばん低い高さ（床からではなく、印の座標の高さ。同じ人の中の差だけを見る）。重心の沈み・かたさは床反力から。変化は 後 − 前（度・cm）か %。')
  say()
  say('| 変え方 | 人 | 着地の膝の曲がり（度） | 接地中の膝の曲がりの山（度） | 着地からの膝の曲がりの増え（度） | 骨盤のいちばん低い高さ（cm） | 重心の沈み（%） | 付けた点の沈み（%） | 上下の脚のかたさ（%） | 接地時間（%） |')
  say('|---|---|---|---|---|---|---|---|---|---|')
  for (const p of PAIRS) {
    const get = pairOf(p)
    const ss = subs.filter((s) => get(s))
    const d = (k: string, pct: boolean) => {
      const v = ss.map((s) => {
        const [x, y] = get(s)!
        const A = x.tru[k]
        const B = y.tru[k]
        return pct ? change(A, B) : B - A
      }).filter(Number.isFinite)
      return `${sg(mean(v), 1)} ± ${fx(sd(v), 1)}（増えた ${v.filter((x) => x > 0).length}/${v.length}）`
    }
    say(`| ${p.name} | ${ss.length} | ${d('kneeLand', false)} | ${d('kneeMax', false)} | ${d('kneeGive', false)} | ${d('pelvisMid', false)} | ${d('comDrop', true)} | ${d('sink', true)} | ${d('kTrue', true)} | ${d('contact', true)} |`)
  }
  say()
  say('### 腰スマホの値のどれが、同じ人の中で正解を追えるか')
  say()
  say('同じ人の中の相関：人ごとに、その人の条件の平均を引いてから（測った値は平均に対する %、膝は度、骨盤の高さは cm）、全員分をまとめて相関を出した。' +
    '人の差（体格・付け方）を除いた、同じ人の中で動いたときの合い方。1 に近いほど、正解が増えたときに測った値も増える（−1 なら逆に動く）。')
  say()
  const PROX: [string, string][] = [
    ['sink', '腰の沈み込み（sinkCm）'], ['stiff', 'かたさの見積もり（加速度の山 ÷ 沈み込み）'], ['peak', '上下の加速度の山'], ['duty', '接地の割合（有効接地時間 ÷ 1歩）'],
    ['sinkDuty', '着地から離地まで ÷ 1歩'], ['contactMs', '有効接地時間'], ['sinkCt', '着地から離地まで'], ['bounce', '上下動'], ['cadence', 'ピッチ（参考）'],
  ]
  const TR: [string, string, boolean][] = [
    ['kneeMax', '膝の曲がりの山', false], ['kneeGive', '膝の曲がりの増え', false], ['pelvisMid', '骨盤のいちばん低い高さ', false],
    ['comDrop', '重心の沈み', true], ['sink', '付けた点の沈み', true], ['kTrue', '脚のかたさ', true], ['contact', '接地時間', true],
  ]
  // groups：人ごとの、いっしょに比べる走りの組
  // noCad：本当のピッチの変化を除いた相関（偏相関）。同じ速さの条件はほとんどがピッチを変える条件なので、ピッチといっしょに動いた分を除いても追えるかを見る
  const within = (groups: string[][], noCad = false) => {
    const rows: string[] = []
    for (const [pk, pn] of PROX) {
      const cells = TR.map(([tk, , tpct]) => {
        const xs: number[] = []
        const ys: number[] = []
        const zs: number[] = []
        for (const g of groups) {
          const ag = g.map((k) => by.get(k)).filter((a): a is Agg => !!a && Number.isFinite(a.app[pk]) && Number.isFinite(a.tru[tk]))
          if (ag.length < 2) continue
          const ma = mean(ag.map((a) => a.app[pk]))
          const mt = mean(ag.map((a) => a.tru[tk]))
          const mc = mean(ag.map((a) => a.tru.cadence))
          for (const a of ag) {
            xs.push(((a.app[pk] - ma) / ma) * 100)
            ys.push(tpct ? ((a.tru[tk] - mt) / mt) * 100 : a.tru[tk] - mt)
            zs.push(((a.tru.cadence - mc) / mc) * 100)
          }
        }
        if (!noCad) return fx(corr(xs, ys), 2)
        const [rxy, rxz, ryz] = [corr(xs, ys), corr(xs, zs), corr(ys, zs)]
        return fx((rxy - rxz * ryz) / Math.sqrt((1 - rxz * rxz) * (1 - ryz * ryz)), 2)
      })
      rows.push(`| ${pn} | ${cells.join(' | ')} |`)
    }
    return rows
  }
  // 同じ速さの組：人ごとに、ふつうの走りと、それに合わせた（同じ速さの）条件の走り
  const sameGroups: string[][] = []
  for (const s of subs) {
    const m = new Map<string, string[]>()
    for (const c of ['lowfreq', 'highfreq', 'trunklean']) {
      const a = matchOf(s, c)
      if (a) m.set(a, [...(m.get(a) ?? [`${s}:${a}`]), `${s}:${c}`])
    }
    sameGroups.push(...m.values())
  }
  say(`同じ速さの条件（ふつう・ピッチを下げる・上げる・上体を前に倒す。ふつうは、ベルトの速さが合うもの。${sameGroups.length} 組、${sameGroups.reduce((n, g) => n + g.length, 0)} 本）：`)
  say()
  say(`| 腰スマホの値 | ${TR.map((t) => t[1]).join(' | ')} |`)
  say(`|---|${TR.map(() => '---').join('|')}|`)
  for (const r of within(sameGroups)) say(r)
  say()
  say('同じ組で、本当のピッチの変化を除いた相関（偏相関。ピッチといっしょに動いた分を除いても、正解を追えるか。ピッチの行は意味がない）：')
  say()
  say(`| 腰スマホの値 | ${TR.map((t) => t[1]).join(' | ')} |`)
  say(`|---|${TR.map(() => '---').join('|')}|`)
  for (const r of within(sameGroups, true)) say(r)
  say()
  say('5つの速さ（秒速 2.78〜5.0m。速さが変わると全部がいっしょに動くので、参考）：')
  say()
  say(`| 腰スマホの値 | ${TR.map((t) => t[1]).join(' | ')} |`)
  say(`|---|${TR.map(() => '---').join('|')}|`)
  for (const r of within(subs.map((s) => SPEED_KEYS.map((k) => `${s}:${k}`)))) say(r)
  say()

  // ---- ⑤ 限界 ----
  say('## ⑤ この実験で分からないこと')
  say()
  say('- ピッチを下げる走り（lowfreq）は、メトロノームに合わせて歩幅を大きくした走りで、本人がやる「わざと腰を落とす」（膝を曲げたまま低く走る）とは同じではない。' +
    '公開のデータに、同じ人がわざと腰を落として走った記録はない。腰落ちを言えるかは、本人の答えつきの記録（/lab/ の腰を少し・中・深く落とす区間）で確かめる')
  say('- 同じ速さの条件は、上体を前に倒す走りのほかはピッチを変える走りなので、④ の同じ人の中の相関の多くは、ピッチの変化といっしょに動いた分。膝の曲がりの山の変化も数度と小さい（④ の表）')
  say('- 上体を前に倒す（trunklean）は、倒す量を決めず目で見ただけの条件（論文）。猫背とも同じではない')
  say('- 印から作った値なので、ベルトの中でのスマホの揺れ・ゆるさ・着地の衝撃の細かい揺れは入らない（sim/phone.sim.ts と同じ）。トレッドミルだけ')
  say('- ふつうの走りとほかの条件は別々のファイル（同じ日・続けて走った）。付け直しはないので、実機で付け直したときの差は入らない')
  say('- 骨盤の印は4つ（腸骨稜の印がない）。向きは4つの印の集まりから出す')
  say()
  writeFileSync(OUT, lines.join('\n') + '\n')

  // 道がこわれたら気づけるように：ピッチは同じ人の中でも合う
  const cad = allRows[0].find((r) => r.item.key === 'cadence')!
  if (cad.n >= 3) expect(cad.agree / cad.n).toBeGreaterThan(0.8)
})
