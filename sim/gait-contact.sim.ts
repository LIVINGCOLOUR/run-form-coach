// 仮想実験（カメラ版の接地時間と左右差）：真横のスマホの骨格（毎秒12.5コマ、2割は1コマ抜け）から、接地時間と左右差を測れるか。
//   研究データ（RBDS・Riglet・Van Hooren）の3次元の走りを、sim/gait.sim.ts と同じ仮想のスマホ（真横・1.2m・高さ80cm・超広角、点のぶれ1%、
//   奥の脚の点は手前へ3割寄る、左右の名前の取り違え 1秒に0.5回）で映し、床反力（Riglet は研究の接地の印）の接地と比べる。
//   比べる測り方：
//     A：いまの sim/gait.sim.ts の測り方（足の一番低い点が床から脚の長さの4%以内のコマの割合 × 1歩の長さ。両脚をまとめた値）
//     B：1歩ずつ、手前の足の一番低い点の高さを、コマの間をまっすぐつないで線（脚の長さの3%）を横切る時刻を出す
//     C：たくさんの周を重ねて（たたんで）、手前の足の一番低い点の高さが線（3%）より下の長さ
//     D：アプリのコード（src/modes/camera/stance.ts の stanceOf）。重ねて、着地を足首の前後の動き、離地を膝がいちばん伸びたところで決める
//     D'：D で、区切りの時刻をひな形に合わせて直さない（refine 0）
//     比べの基準：1周の長さ × みんなの接地の割合の真ん中（接地の割合が変わらないとしたときの値。ピッチだけで分かる分）
//   ① 走りごとの合い方 ② 同じ人の中の変化（速さ、同じ速さでピッチを下げる・上げる・上体を前に倒す）
//   ③ コマの数（毎秒12.5（抜けあり）・15・20・30）と点のぶれ（1%・2%）、奥の脚の寄せ（3割・なし）でどう変わるか
//   ④ 左右差：山を手前・奥に振り分けられるか、手前と奥の1歩の時間・接地時間の差、測る長さを延ばしたときのぶれ、両側から撮ったとき
// 動かし方：RBDS_DIR=… RIGLET_DIR=… VH_DIR=… VH_CAD_DIR=… npx vitest run --config sim/vitest.config.ts sim/gait-contact.sim.ts（結果は sim/result-gait-contact.md。数分）
//   試しに少ない人数で流す：GC_MAX=3（結果の置き場所は SIM_OUT で変えられる。試しの流しでは書き換えない）
//   stance.ts の数字を振って試す：GC_SET=bins=30,lineDelta=0.05、映し方を絞る：GC_ONLY=log,30（どちらも結果のファイルは書き換えない）
import { describe, it as itAll } from 'vitest'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadRbdsLanding, loadRigletLanding, loadVhLanding, type LandingTrial, type Contact } from './landing-data'
import { bodyAt, filmFrames, runningSpan } from './landing-film'
import type { Body } from './camera'
import type { V3 } from './rbds'
import { LandingMeter, type Peak } from '../src/modes/camera/landing'
import { labelPeaks, stanceOf, type StanceResult } from '../src/modes/camera/stance'
import { legLength } from '../src/modes/camera/geometry'
import { L } from '../src/modes/camera/landmarks'
import { STANCE } from '../src/modes/camera/params'
import type { Frame } from '../src/core/types'

const RBDS = process.env.RBDS_DIR
const RIGLET = process.env.RIGLET_DIR
const VH = process.env.VH_DIR
const VH_CAD = process.env.VH_CAD_DIR
const MAX = Number(process.env.GC_MAX ?? 0)
const SET = process.env.GC_SET
const ONLY = process.env.GC_ONLY?.split(',')
const OUT = process.env.SIM_OUT ?? (MAX || SET || ONLY ? '' : 'sim/result-gait-contact.md')
if (SET)
  for (const kv of SET.split(',')) {
    const [k, v] = kv.split('=')
    if (!(k in STANCE)) throw new Error(`STANCE に ${k} はありません`)
    ;(STANCE as Record<string, number>)[k] = Number(v)
  }
const ANY = !!(RBDS || RIGLET || VH || VH_CAD)

function loadAll(skipped: string[]): LandingTrial[] {
  const out: LandingTrial[] = []
  const tryPush = (fn: () => LandingTrial, what: string) => {
    try {
      const tr = fn()
      if (tr.contacts.length < 10) throw new Error(`接地が ${tr.contacts.length} 回しかありません`)
      out.push(tr)
    } catch (e) {
      skipped.push(`${what}：${(e as Error).message}`)
    }
  }
  const lim = <T,>(xs: T[]) => (MAX ? xs.slice(0, MAX) : xs)
  if (RBDS) {
    const ids = lim([...new Set(readdirSync(RBDS).filter((f) => /^RBDS\d+static\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort())
    for (const id of ids) for (const sp of ['25', '35', '45']) if (existsSync(join(RBDS, `${id}runT${sp}forces.txt`))) tryPush(() => loadRbdsLanding(RBDS, id, sp), `${id} ${sp}`)
  }
  if (RIGLET) {
    for (const id of lim(readdirSync(RIGLET).filter((f) => !f.includes('.')).sort())) {
      for (const [pace, cond] of [['Comfortable', '楽'], ['Fast', '速い']]) {
        const p = join(RIGLET, id, `Session1/Treadmill_Run/Treadmill_Run_${pace}/Post_Process/Treadmill_Run_${pace}.c3d`)
        if (existsSync(p)) tryPush(() => loadRigletLanding(p, id, cond), `${id} ${pace}`)
      }
    }
  }
  const vhFiles = (dir: string | undefined, re: RegExp, cond: string) => {
    if (!dir) return
    for (const f of lim(readdirSync(dir).sort().filter((f) => re.test(f)))) tryPush(() => loadVhLanding(join(dir, f), f.slice(0, 6), cond), f)
  }
  vhFiles(VH, /^Sub_\d+_333(ms)?\.c3d$/i, '333')
  vhFiles(VH, /^Sub_\d+_trunklean\.c3d$/i, 'trunklean')
  vhFiles(VH_CAD, /^Sub_\d+_lowfreq\.c3d$/i, 'lowfreq')
  vhFiles(VH_CAD, /^Sub_\d+_highfreq\.c3d$/i, 'highfreq')
  return out
}

// ---- 小さな道具 ----
const fin = (xs: number[]) => xs.filter(Number.isFinite)
const med = (xs: number[]) => {
  const s = fin(xs).sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : NaN
}
const mean = (xs: number[]) => {
  const s = fin(xs)
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : NaN
}
const sd = (xs: number[]) => {
  const m = mean(xs)
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))
}
const q = (xs: number[], p: number) => {
  const s = fin(xs).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
function corr(a: number[], b: number[]) {
  const ps = a.map((x, i) => [x, b[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  const n = ps.length
  if (n < 3) return NaN
  const ma = ps.reduce((s, p) => s + p[0], 0) / n
  const mb = ps.reduce((s, p) => s + p[1], 0) / n
  const sab = ps.reduce((s, p) => s + (p[0] - ma) * (p[1] - mb), 0)
  const saa = ps.reduce((s, p) => s + (p[0] - ma) ** 2, 0)
  const sbb = ps.reduce((s, p) => s + (p[1] - mb) ** 2, 0)
  return sab / Math.sqrt(saa * sbb)
}
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : '-')
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '-')
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '-')
const ms = (x: number) => (Number.isFinite(x) ? `${(x * 1000).toFixed(0)}ms` : '-')
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%（${a}/${b}）` : '-')
// 左右差の指数（%）：(a − b) ÷ 平均 × 100
const asym = (a: number, b: number) => ((a - b) / ((a + b) / 2)) * 100

// ---- 両側から撮る：体を左右に映す（右と左の印を入れ替え、横の位置を体の真ん中で折り返す） ----
function mirrored(body: (t: number) => Body, z0: number): (t: number) => Body {
  const fz = (p: V3 | undefined): V3 | undefined => (p ? [p[0], p[1], 2 * z0 - p[2]] : undefined)
  return (t) => {
    const b = body(t)
    return {
      hipR: fz(b.hipL)!, hipL: fz(b.hipR)!, kneeR: fz(b.kneeL)!, kneeL: fz(b.kneeR)!, ankleR: fz(b.ankleL)!, ankleL: fz(b.ankleR)!,
      heelR: fz(b.heelL)!, heelL: fz(b.heelR)!, toeR: fz(b.toeL)!, toeL: fz(b.toeR)!, pelvis: fz(b.pelvis)!,
      shR: fz(b.shL), shL: fz(b.shR), ear: fz(b.ear), nose: fz(b.nose), earR: fz(b.earL), earL: fz(b.earR),
    }
  }
}

// ---- 本当の値（仮想のスマホは右から見るので、手前は右の脚） ----
interface Truth {
  stanceN: number // 手前（右）の接地時間の平均（秒）
  stanceF: number
  stride: number // 1周の長さ（手前の着地から次の手前の着地、中央値）
  stepN: number // 奥の着地 → 手前の着地（平均、秒）
  stepF: number
}
function truthOf(cs0: Contact[], t0: number, t1: number): Truth {
  const cs = cs0.filter((c) => c.on >= t0 && c.on < t1).sort((a, b) => a.on - b.on)
  const st = (s: 'L' | 'R') => mean(cs.filter((c) => c.side === s).map((c) => c.off - c.on))
  const stepN: number[] = []
  const stepF: number[] = []
  const strides: number[] = []
  for (let i = 1; i < cs.length; i++) {
    const d = cs[i].on - cs[i - 1].on
    if (d < 0.2 || d > 0.6 || cs[i].side === cs[i - 1].side) continue
    ;(cs[i].side === 'R' ? stepN : stepF).push(d)
  }
  for (let i = 2; i < cs.length; i++) if (cs[i].side === 'R' && cs[i - 2].side === 'R' && cs[i - 1].side === 'L') strides.push(cs[i].on - cs[i - 2].on)
  return { stanceN: st('R'), stanceF: st('L'), stride: med(strides), stepN: mean(stepN), stepF: mean(stepF) }
}

// ---- A・B・C（足の点の高さで見る測り方） ----
const lowOf = (f: Frame, s: 'L' | 'R') => (s === 'L' ? Math.max(f[L.leftHeel].y, f[L.leftFoot].y) : Math.max(f[L.rightHeel].y, f[L.rightFoot].y))

// A：いまの sim/gait.sim.ts の測り方（両脚の一番低い点、床から4%以内のコマの割合 × 1歩の長さ）
function methodA(frames: { t: number; f: Frame }[], stride: number) {
  const legM = med(frames.map(({ f }) => legLength(f)))
  const lows = frames.map(({ f }) => Math.max(lowOf(f, 'L'), lowOf(f, 'R')))
  const floor = q(lows, 0.95)
  return (lows.filter((y) => y > floor - 0.04 * legM).length / lows.length) * (stride / 2)
}

// 手前の山 → 次の手前の山（区切りを直さない）
function rawStrides(peaks: Peak[], near: 'L' | 'R'): [number, number][] {
  const lab = labelPeaks(peaks, near)
  const out: [number, number][] = []
  for (let i = 2; i < lab.length; i++) {
    const [a, b, c] = [lab[i - 2], lab[i - 1], lab[i]]
    if (a.near && !b.near && c.near && c.t - a.t >= STANCE.strideMin && c.t - a.t <= STANCE.strideMax) out.push([a.t, c.t])
  }
  return out
}

// B：1歩ずつ、コマの間をまっすぐつないで、手前の足の高さが線を横切る時刻
function methodB(frames: { t: number; f: Frame }[], strides: [number, number][], th = 0.03) {
  const legM = med(frames.map(({ f }) => legLength(f)))
  const ys = frames.map(({ f }) => lowOf(f, 'R') / legM)
  const floor = q(ys, 0.9)
  const out: number[] = []
  let j = 0
  for (const [a, b] of strides) {
    while (j < frames.length && frames[j].t < a) j++
    const idx: number[] = []
    for (let k = j; k < frames.length && frames[k].t < b; k++) idx.push(k)
    const h = idx.map((k) => floor - ys[k])
    const i1 = h.findIndex((v) => v < th)
    if (i1 <= 0) continue
    let i3 = -1
    for (let k = i1 + 1; k < h.length; k++)
      if (h[k] >= th) {
        i3 = k
        break
      }
    if (i3 < 0) continue
    const tc = (i: number, k: number) => frames[idx[i]].t + ((frames[idx[k]].t - frames[idx[i]].t) * (th - h[i])) / (h[k] - h[i])
    out.push(tc(i3 - 1, i3) - tc(i1 - 1, i1))
  }
  return out.length >= 5 ? med(out) : NaN
}

// C：重ねて、手前の足の高さが線より下の、いちばん長く続く長さ
function methodC(frames: { t: number; f: Frame }[], strides: [number, number][], th = 0.03, bins = 40) {
  const legM = med(frames.map(({ f }) => legLength(f)))
  const bs: number[][] = Array.from({ length: bins }, () => [])
  let j = 0
  for (const [a, b] of strides) {
    while (j < frames.length && frames[j].t < a) j++
    for (let k = j; k < frames.length && frames[k].t < b; k++) bs[Math.min(bins - 1, Math.floor(((frames[k].t - a) / (b - a)) * bins))].push(lowOf(frames[k].f, 'R') / legM)
  }
  const y = bs.map((x) => (x.length ? med(x) : NaN))
  const top = fin(y).sort((a, b) => b - a)
  const floor = med(top.slice(0, Math.round(bins * 0.2)))
  const ok = y.map((v) => !Number.isFinite(v) || floor - v < th)
  let best = 0
  let run = 0
  for (let k = 0; k < bins * 2; k++) {
    run = ok[k % bins] ? run + 1 : 0
    best = Math.max(best, Math.min(run, bins))
  }
  return (best / bins) * med(strides.map(([a, b]) => b - a))
}

// ---- 1本を映して測る ----
interface Meas {
  A: number
  B: number
  C: number
  D: StanceResult | null
  D0: StanceResult | null // 区切りを直さない
  halves: [StanceResult | null, StanceResult | null]
  lab: { name: number; alt: number } // 山の手前・奥の振り分けが当たった割合（名前のまま／交互の並び＋多数決＝アプリ）
}
interface Conf {
  key: string
  label: string
  timing: number | 'log'
  sigma: number
  collapse: number
  mirror?: boolean
}
const CONFS: Conf[] = [
  { key: 'log', label: '毎秒12.5コマ（実機の間隔、2割は1コマ抜け）・ぶれ1%', timing: 'log', sigma: 0.01, collapse: 0.3 },
  { key: 'log2', label: '毎秒12.5コマ・ぶれ2%', timing: 'log', sigma: 0.02, collapse: 0.3 },
  { key: 'log0', label: '毎秒12.5コマ・ぶれ1%・奥の脚を寄せない', timing: 'log', sigma: 0.01, collapse: 0 },
  { key: '15', label: '毎秒15コマ・ぶれ1%', timing: 15, sigma: 0.01, collapse: 0.3 },
  { key: '20', label: '毎秒20コマ・ぶれ1%', timing: 20, sigma: 0.01, collapse: 0.3 },
  { key: '30', label: '毎秒30コマ・ぶれ1%', timing: 30, sigma: 0.01, collapse: 0.3 },
  { key: 'mir', label: '毎秒12.5コマ・ぶれ1%・左から撮る（体を左右に映した）', timing: 'log', sigma: 0.01, collapse: 0.3, mirror: true },
]

interface Rec {
  tr: LandingTrial
  truth: Truth
  halfTruth: [Truth, Truth]
  m: Meas
}

function measure(tr: LandingTrial, k: number, c: Conf): Rec | null {
  const [t0, t1] = runningSpan(tr)
  let body = (t: number) => bodyAt(tr, t)
  let contacts = tr.contacts
  if (c.mirror) {
    body = mirrored(body, bodyAt(tr, t0).pelvis[2])
    contacts = tr.contacts.map((x) => ({ ...x, side: x.side === 'R' ? 'L' : 'R' }))
  }
  const frames = filmFrames(body, t0, t1 - t0, { timing: c.timing, seed: 1000 + k, noise: { sigma: c.sigma, collapse: c.collapse } })
  if (frames.length < 100) return null
  const lm = new LandingMeter('lead')
  for (const { t, f } of frames) lm.update(f, t)
  const peaks = lm.peaks
  const truth = truthOf(contacts, t0, t1)
  const tm = (t0 + t1) / 2
  const halfTruth: [Truth, Truth] = [truthOf(contacts, t0, tm), truthOf(contacts, tm, t1)]
  const raw = rawStrides(peaks, 'R')
  const T = med(raw.map(([a, b]) => b - a))
  // 山の手前・奥の振り分けの当たり：山のあと −0.1〜+0.25 秒で一番近い着地の脚
  const truthSide = (t: number) => {
    let best: 'L' | 'R' | null = null
    let bd = 1
    for (const x of contacts) {
      const d = x.on - t
      if (d > -0.1 && d < 0.25 && Math.abs(d) < bd) (bd = Math.abs(d)), (best = x.side)
    }
    return best
  }
  const sorted = [...peaks].sort((a, b) => a.t - b.t)
  const lab = labelPeaks(sorted, 'R')
  let okName = 0
  let okAlt = 0
  let n = 0
  sorted.forEach((p, i) => {
    const s = truthSide(p.t)
    if (!s) return
    n++
    if ((p.side === 'R') === (s === 'R')) okName++
    if (lab[i].near === (s === 'R')) okAlt++
  })
  const half = (a: number, b: number) =>
    stanceOf(
      frames.filter((x) => x.t >= a && x.t < b),
      peaks.filter((p) => p.t >= a && p.t < b),
    )
  return {
    tr,
    truth,
    halfTruth,
    m: {
      A: methodA(frames, T),
      B: methodB(frames, raw),
      C: methodC(frames, raw),
      D: stanceOf(frames, peaks),
      D0: stanceOf(frames, peaks, { ...STANCE, refine: 0 }),
      halves: [half(t0, tm), half(tm, t1)],
      lab: { name: okName / n, alt: okAlt / n },
    },
  }
}

// ---- 比べる値 ----
interface Est {
  name: string
  val: (r: Rec) => number // 測った値
  tru: (r: Rec) => number // 本当の値
}
const DUTY0 = { v: 0.37 } // みんなの接地の割合の真ん中（流すときに本当の値から決め直す）
const contactEsts: Est[] = [
  { name: 'A：いまの測り方（両脚、床から4%以内のコマの割合 × 1歩）', val: (r) => r.m.A, tru: (r) => (r.truth.stanceN + r.truth.stanceF) / 2 },
  { name: 'B：1歩ずつコマの間をつなぐ（手前の足の高さ）', val: (r) => r.m.B, tru: (r) => r.truth.stanceN },
  { name: 'C：重ねる＋手前の足の高さ', val: (r) => r.m.C, tru: (r) => r.truth.stanceN },
  { name: "D'：重ねる＋足首の前後と膝（区切りを直さない）", val: (r) => r.m.D0?.nearLeg.contact ?? NaN, tru: (r) => r.truth.stanceN },
  { name: 'D：重ねる＋足首の前後と膝（アプリ stance.ts、手前の脚）', val: (r) => r.m.D?.nearLeg.contact ?? NaN, tru: (r) => r.truth.stanceN },
  { name: 'D：同じ測り方の奥の脚', val: (r) => r.m.D?.farLeg.contact ?? NaN, tru: (r) => r.truth.stanceF },
  { name: '比べの基準：1周の長さ × 接地の割合の真ん中（ピッチだけで分かる分）', val: (r) => (r.m.D?.stride ?? NaN) * DUTY0.v, tru: (r) => r.truth.stanceN },
]
const dutyEsts: Est[] = [
  { name: 'D：手前の脚の接地の割合（接地時間 ÷ 1周）', val: (r) => r.m.D?.nearLeg.duty ?? NaN, tru: (r) => r.truth.stanceN / r.truth.stride },
  { name: 'D：奥の脚の接地の割合', val: (r) => r.m.D?.farLeg.duty ?? NaN, tru: (r) => r.truth.stanceF / r.truth.stride },
  { name: "D'：手前の脚の接地の割合（区切りを直さない）", val: (r) => r.m.D0?.nearLeg.duty ?? NaN, tru: (r) => r.truth.stanceN / r.truth.stride },
]

const PAIRS: [string, string, string, string][] = [
  ['RBDS 時速9 → 12.6km', 'rbds', '25', '35'],
  ['RBDS 時速12.6 → 16.2km', 'rbds', '35', '45'],
  ['Riglet 楽 → 速い', 'riglet', '楽', '速い'],
  ['Van Hooren 同じ速さでピッチを下げる', 'vh', '333', 'lowfreq'],
  ['Van Hooren 同じ速さでピッチを上げる', 'vh', '333', 'highfreq'],
  ['Van Hooren 同じ速さで上体を前に倒す', 'vh', '333', 'trunklean'],
]
function pairsOf(recs: Rec[], ds: string, a: string, b: string): [Rec, Rec][] {
  const out: [Rec, Rec][] = []
  for (const r of recs.filter((x) => x.tr.dataset === ds && x.tr.cond === a)) {
    const o = recs.find((x) => x.tr.dataset === ds && x.tr.subject === r.tr.subject && x.tr.cond === b)
    if (o) out.push([r, o])
  }
  return out
}
const BIG = 0.05 // 意味のある変化：前の走りの値の5%以上
interface Track {
  n: number
  same: number
  nBig: number
  sameBig: number
  dt: number[]
  dc: number[]
}
function track(recs: Rec[], e: Est, ds: string, a: string, b: string): Track {
  const t: Track = { n: 0, same: 0, nBig: 0, sameBig: 0, dt: [], dc: [] }
  for (const [r, o] of pairsOf(recs, ds, a, b)) {
    const dt = e.tru(o) - e.tru(r)
    const dc = e.val(o) - e.val(r)
    if (!Number.isFinite(dt) || !Number.isFinite(dc)) continue
    t.n++
    t.dt.push(dt)
    t.dc.push(dc)
    const same = Math.sign(dt) === Math.sign(dc)
    if (same) t.same++
    if (Math.abs(dt) >= BIG * Math.abs(e.tru(r))) {
      t.nBig++
      if (same) t.sameBig++
    }
  }
  return t
}
function trackAll(recs: Rec[], e: Est) {
  const ts = PAIRS.map(([, ds, a, b]) => track(recs, e, ds, a, b))
  const sum = (k: 'n' | 'same' | 'nBig' | 'sameBig') => ts.reduce((s, t) => s + t[k], 0)
  return { ts, n: sum('n'), same: sum('same'), nBig: sum('nBig'), sameBig: sum('sameBig') }
}

interface AsymEst {
  name: string
  val: (r: StanceResult | null) => number
  tru: (t: Truth) => number
}
const aStep: AsymEst = { name: '1歩の時間（D：手前・奥に振り分けた山の間隔）', val: (r) => (r ? asym(r.stepNear, r.stepFar) : NaN), tru: (t) => asym(t.stepN, t.stepF) }
// 重ねた着地の位相（奥の脚は奥の足首の前後から）で分けた1歩の時間（アプリでは使わない）
const aStepPhase: AsymEst = {
  name: '1歩の時間（重ねた着地の位相から。使わない）',
  val: (r) => {
    if (!r) return NaN
    const far = ((((r.farLeg.on - r.nearLeg.on) % 1) + 1) % 1) * r.stride
    return asym(r.stride - far, far)
  },
  tru: (t) => asym(t.stepN, t.stepF),
}
const aContact: AsymEst = { name: '接地時間（D：手前の脚 − 奥の脚）', val: (r) => (r ? asym(r.nearLeg.contact, r.farLeg.contact) : NaN), tru: (t) => asym(t.stanceN, t.stanceF) }

describe.skipIf(!ANY)('カメラ版の接地時間と左右差', () => {
  itAll('研究データを仮想のスマホで映して、床反力の接地と比べる', () => {
    const skipped: string[] = []
    const trials = loadAll(skipped)
    const byConf = new Map<string, Rec[]>()
    for (const c of CONFS.filter((x) => !ONLY || ONLY.includes(x.key) || x.key === 'log')) byConf.set(c.key, trials.map((tr, k) => measure(tr, k, c)).filter((r): r is Rec => !!r && !!r.m.D))
    const main = byConf.get('log')!
    DUTY0.v = med(main.map((r) => r.truth.stanceN / r.truth.stride))
    const lines: string[] = []
    const P = (...xs: string[]) => lines.push(...xs)
    P('# カメラ版の接地時間と左右差（仮想実験 sim/gait-contact.sim.ts）', '')
    P(
      '研究データ（RBDS：時速9・12.6・16.2km、Riglet：楽・速い、Van Hooren：秒速3.33m と、同じ速さでピッチを下げる・上げる・上体を前に倒す）の走りの最初の60秒までを、sim/gait.sim.ts と同じ仮想のスマホ（真横・1.2m・高さ80cm・超広角、点のぶれ1%、奥の脚の点は手前へ3割寄る、左右の名前の取り違え 1秒に0.5回、One Euro でならす）で映し、骨格のコマから接地時間と左右差を出して、床反力（Riglet は研究の接地の印）の接地と比べた。接地時間・左右差は記録だけの項目で、声・判定・点数・画面には使っていない。仮想のスマホは右から見るので、手前は右の脚。',
      '',
    )
    P(`使えた走り：${main.length}本（${new Set(main.map((r) => `${r.tr.dataset}-${r.tr.subject}`)).size}人）。使えなかった走り：${skipped.length ? skipped.join('、') : 'なし'}`, '')
    P(`stance.ts の数字（params.ts の STANCE）：${Object.entries(STANCE).map(([k, v]) => `${k} ${v}`).join('・')}`, '')

    // まとめ
    const dD = contactEsts[4]
    const tD = trackAll(main, dD)
    const tNull = trackAll(main, contactEsts[6])
    const tA = trackAll(main, contactEsts[0])
    const tDuty = trackAll(main, dutyEsts[0])
    P('## まとめ', '')
    P(
      `- 接地時間（手前の脚、毎秒12.5コマ）：アプリの測り方 D は、走りどうしの相関 ${f2(corr(main.map(dD.val), main.map(dD.tru)))}・かたより ${ms(med(main.map((r) => dD.val(r) - dD.tru(r))))}。同じ人の中の意味のある変化（5% 以上）の向きが合ったのは ${pct(tD.sameBig, tD.nBig)}（いまの測り方 A は ${pct(tA.sameBig, tA.nBig)}）。ただし、ピッチだけから見込む比べの基準でも ${pct(tNull.sameBig, tNull.nBig)} 合う（速さやピッチを変えると、接地時間は1周の長さといっしょに変わるため）`,
      `- ピッチで説明できない分（接地の割合＝接地時間 ÷ 1周）：意味のある変化（5% 以上）の向きが合ったのは ${pct(tDuty.sameBig, tDuty.nBig)}・変化どうしの相関 ${f2(corr(tDuty.ts.flatMap((t) => t.dt), tDuty.ts.flatMap((t) => t.dc)))}（② の下の表）`,
    )
    for (const c of CONFS.filter((x) => byConf.has(x.key) && ['log', '15', '20', '30'].includes(x.key))) {
      const rs = byConf.get(c.key)!
      const t = trackAll(rs, dD)
      const td = trackAll(rs, dutyEsts[0])
      P(`- ${c.label}：接地時間の相関 ${f2(corr(rs.map(dD.val), rs.map(dD.tru)))}、変化の向き（5% 以上）${pct(t.sameBig, t.nBig)}、接地の割合の変化の向き（5% 以上）${pct(td.sameBig, td.nBig)}`)
    }
    {
      const ad = (ae: AsymEst) => main.map((r) => ae.val(r.m.D) - ae.tru(r.truth))
      P(
        `- 左右差：山を手前・奥に振り分けるのは ${(mean(main.map((r) => r.m.lab.alt)) * 100).toFixed(1)}% 当たる（名前のままなら ${(mean(main.map((r) => r.m.lab.name)) * 100).toFixed(1)}%）。` +
          `ただし手前と奥の差は、1歩の時間でかたより ${f1(mean(ad(aStep)))}%・ぶれ ${f1(sd(ad(aStep)))}%、接地時間でかたより ${f1(mean(ad(aContact)))}%・ぶれ ${f1(sd(ad(aContact)))}% と、健康な人の本当の左右差（真ん中 ${f1(med(main.map((r) => Math.abs(aStep.tru(r.truth)))))}%・${f1(med(main.map((r) => Math.abs(aContact.tru(r.truth)))))}%）よりずっと大きい（④）`,
      )
    }
    P('')

    // ① 走りごと
    P('## ① 測った値と本当の値（走りごと、毎秒12.5コマ・ぶれ1%）', '')
    P('| 測り方 | 本 | 相関 | 測った − 本当（中央値） | 差の散らばり（下から1割〜上から1割） |', '|---|---|---|---|---|')
    for (const e of [...contactEsts, ...dutyEsts]) {
      const v = main.map(e.val)
      const t = main.map(e.tru)
      const d = v.map((x, i) => x - t[i])
      const fm = dutyEsts.includes(e) ? f3 : ms
      P(`| ${e.name} | ${fin(v).length} | ${f2(corr(v, t))} | ${fm(med(d))} | ${fm(q(d, 0.1))}〜${fm(q(d, 0.9))} |`)
    }
    P('')
    const sN = main.map((r) => r.truth.stanceN)
    P(`本当の接地時間（手前の脚）：真ん中 ${ms(med(sN))}（下から1割 ${ms(q(sN, 0.1))}〜上から1割 ${ms(q(sN, 0.9))}）。接地の割合の真ん中 ${f3(DUTY0.v)}`, '')

    // ② 同じ人の中の変化
    P('## ② 同じ人の中の変化を、同じ向きに追うか（毎秒12.5コマ・ぶれ1%）', '')
    P('同じ人の2つの走りの差（あとの走り − 前の走り）。同じ向き＝本当の差と測った差の符号が合った人。意味のある変化＝本当の差が前の走りの値の5% 以上の人だけで数えたもの。', '')
    const pairTable = (es: Est[], fm: (x: number) => string) => {
      P('| 比べ | 測り方 | 人数 | 本当の差（中央値） | 測った差（中央値） | 同じ向き | 意味のある変化で同じ向き | 差どうしの相関 |', '|---|---|---|---|---|---|---|---|')
      for (const [label, ds, a, b] of PAIRS) {
        for (const e of es) {
          const t = track(main, e, ds, a, b)
          if (!t.n) continue
          P(`| ${label} | ${e.name} | ${t.n} | ${fm(med(t.dt))} | ${fm(med(t.dc))} | ${t.same} / ${t.n} | ${t.nBig ? `${t.sameBig} / ${t.nBig}` : '-'} | ${f2(corr(t.dt, t.dc))} |`)
        }
      }
      for (const e of es) {
        const t = trackAll(main, e)
        P(`| 全部 | ${e.name} | ${t.n} | | | ${pct(t.same, t.n)} | ${pct(t.sameBig, t.nBig)} | ${f2(corr(t.ts.flatMap((x) => x.dt), t.ts.flatMap((x) => x.dc)))} |`)
      }
      P('')
    }
    P('### 接地時間', '')
    pairTable([contactEsts[0], contactEsts[4], contactEsts[5], contactEsts[6]], ms)
    P('### 接地の割合（接地時間 ÷ 1周。ピッチで説明できない分）', '')
    pairTable(dutyEsts.slice(0, 2), f3)

    // ③ コマの数・ぶれ
    P('## ③ コマの数・点のぶれ・奥の脚の寄せで、どう変わるか', '')
    P('D（アプリ stance.ts）。変化の向きは、② の6つの比べを合わせた、意味のある変化（5% 以上）の人だけ。', '')
    P('| 映し方 | 本 | 手前 接地時間 相関 | かたより | 散らばり（1割〜9割） | 変化の向き：接地時間 | 変化の向き：接地の割合 | 奥 接地時間 相関 | 奥 変化の向き：接地の割合 |', '|---|---|---|---|---|---|---|---|---|')
    for (const c of CONFS.filter((x) => byConf.has(x.key) && !x.mirror)) {
      const rs = byConf.get(c.key)!
      const d = rs.map((r) => dD.val(r) - dD.tru(r))
      const t = trackAll(rs, dD)
      const td = trackAll(rs, dutyEsts[0])
      const tf = trackAll(rs, dutyEsts[1])
      const fe = contactEsts[5]
      P(`| ${c.label} | ${rs.length} | ${f2(corr(rs.map(dD.val), rs.map(dD.tru)))} | ${ms(med(d))} | ${ms(q(d, 0.1))}〜${ms(q(d, 0.9))} | ${pct(t.sameBig, t.nBig)} | ${pct(td.sameBig, td.nBig)} | ${f2(corr(rs.map(fe.val), rs.map(fe.tru)))} | ${pct(tf.sameBig, tf.nBig)} |`)
    }
    P('')
    P('同じ映し方で、いまの測り方 A と、比べの基準（ピッチだけ）：', '')
    P('| 映し方 | A 相関 | A 変化の向き | 基準 変化の向き |', '|---|---|---|---|')
    for (const c of CONFS.filter((x) => byConf.has(x.key) && !x.mirror)) {
      const rs = byConf.get(c.key)!
      const a = contactEsts[0]
      const ta = trackAll(rs, a)
      const tn = trackAll(rs, contactEsts[6])
      P(`| ${c.label} | ${f2(corr(rs.map(a.val), rs.map(a.tru)))} | ${pct(ta.sameBig, ta.nBig)} | ${pct(tn.sameBig, tn.nBig)} |`)
    }
    P('')

    // ④ 左右差
    P('## ④ 左右差（手前の脚と奥の脚）', '')
    P('### 山を手前・奥に振り分けられるか', '')
    P('着地の測り方（landing.ts）の山（前にあるほうの足首が一番前に出た瞬間）ごとに、そのあとの着地の脚（正解）と比べた。名前のまま＝骨格の推定の左右の名前。交互の並び＝アプリ（stance.ts の labelPeaks。並びが続くあいだは交互に振り分け、どちらの組が手前かは名前の多数決）。', '')
    P('| 映し方 | 本 | 名前のまま | 交互の並び（アプリ） | 交互の並びで、1本ごとのいちばん低い当たり |', '|---|---|---|---|---|')
    for (const c of CONFS.filter((x) => byConf.has(x.key))) {
      const rs = byConf.get(c.key)!
      P(`| ${c.label} | ${rs.length} | ${(mean(rs.map((r) => r.m.lab.name)) * 100).toFixed(1)}% | ${(mean(rs.map((r) => r.m.lab.alt)) * 100).toFixed(1)}% | ${(Math.min(...rs.map((r) => r.m.lab.alt)) * 100).toFixed(1)}% |`)
    }
    P('')
    P('### 手前と奥の差（右から1本）', '')
    P(
      '左右差の指数 ＝ (手前 − 奥) ÷ 平均 × 100（%）。1歩の時間は「手前の脚の1歩＝奥の着地 → 手前の着地」と「奥の脚の1歩」。かたより＝測った − 本当の平均（真横のスマホでは、奥の脚は遠く・隠れるので、手前と奥で見え方が違い、ない左右差が作られる）。かたよりを引いたぶれ＝その標準偏差（かたよりを、みんなの平均として差し引けたときに残る分）。向きが合った＝本当の左右差が 3% 以上の走りで、測った左右差からかたよりを引いた値の向きが合った割合。',
      '',
    )
    const asymRow = (rs: Rec[], label: string, val: (r: Rec) => number, tru: (r: Rec) => number) => {
      const v = rs.map(val)
      const t = rs.map(tru)
      const d = v.map((x, i) => x - t[i])
      const b = mean(d)
      const big = t.map((x, i) => [x, v[i] - b]).filter(([x, y]) => Math.abs(x) >= 3 && Number.isFinite(y))
      P(`| ${label} | ${fin(v).length} | ${f1(med(t.map(Math.abs)))}% | ${f1(b)}% | ${f1(sd(d))}% | ${f2(corr(v, t))} | ${pct(big.filter(([x, y]) => Math.sign(x) === Math.sign(y)).length, big.length)} |`)
    }
    P('| 映し方 | 測った値 | 本 | 本当の左右差の大きさ（真ん中） | かたより | かたよりを引いたぶれ | 相関 | 向きが合った（本当の差 3% 以上） |', '|---|---|---|---|---|---|---|---|')
    for (const c of CONFS.filter((x) => byConf.has(x.key) && !x.mirror)) {
      const rs = byConf.get(c.key)!
      for (const ae of [aStep, aStepPhase]) asymRow(rs, `${c.label} | ${ae.name}`, (r) => ae.val(r.m.D), (r) => ae.tru(r.truth))
      asymRow(rs, `${c.label} | ${aContact.name}`, (r) => aContact.val(r.m.D), (r) => aContact.tru(r.truth))
    }
    P('')
    // 両側から撮る
    const mir = byConf.get('mir') ?? []
    const both = main.flatMap((r) => {
      const o = mir.find((x) => x.tr.id === r.tr.id)
      return o ? [[r, o] as const] : []
    })
    P('### 両側から撮る（右から1本・左から1本）', '')
    P(
      '右から撮った左右差（手前＝右 − 奥＝左）から、左から撮った左右差（手前＝左 − 奥＝右）を引いて半分にすると、右 − 左 の左右差になり、手前と奥の見え方の違い（かたより）は消える見込み（同じ置き方で撮るとき）。左から撮るのは、体を左右に映して作った（右と左の印を入れ替え、横の位置を折り返す）。本当の左右差は 右 − 左。',
      '',
    )
    P('| 測った値 | 組 | 本当の左右差の大きさ（真ん中） | かたより | かたよりを引いたぶれ | 相関 | 向きが合った（本当の差 3% 以上） |', '|---|---|---|---|---|---|---|')
    for (const ae of [aStep, aContact]) {
      const v = both.map(([r, o]) => (ae.val(r.m.D) - ae.val(o.m.D)) / 2)
      const t = both.map(([r]) => ae.tru(r.truth))
      const d = v.map((x, i) => x - t[i])
      const big = t.map((x, i) => [x, v[i]]).filter(([x, y]) => Math.abs(x) >= 3 && Number.isFinite(y))
      P(`| ${ae.name} | ${fin(v).length} | ${f1(med(t.map(Math.abs)))}% | ${f1(mean(d))}% | ${f1(sd(d))}% | ${f2(corr(v, t))} | ${pct(big.filter(([x, y]) => Math.sign(x) === Math.sign(y)).length, big.length)} |`)
    }
    P('')
    // ぶれ：延ばせば減る分と残る分
    P('### 測る長さを延ばせば減るぶれと、延ばしても残るずれ（毎秒12.5コマ・ぶれ1%、右から1本）', '')
    P(
      '1本が約60秒ある Riglet・Van Hooren の走りで、1本全部（約60秒）と、前半・後半（約30秒ずつ）を同じように測り、「測った − 本当 − かたより」の標準偏差を2つの長さで出した。ぶれ² ＝ 残るずれ² ＋ c ÷ 長さ として2つの長さから c と残るずれを解き、ほかの長さのぶれを見積もった（sim/result-phone-side.md の ④ に近い考え。重ねる周が少ないと形が崩れるので、短い窓では、この形より悪いかもしれない）。見分けられるいちばん小さい左右差 ＝ その長さのぶれの2倍（95% の幅のめやす。かたよりはみんなの平均として差し引けたとき）。',
      '',
    )
    P('| 測った値 | 本 | 約60秒のぶれ | 約30秒のぶれ | 延ばしても残るずれ | 見分けられる左右差：30秒・1分・10分 |', '|---|---|---|---|---|---|')
    const long = main.filter((r) => r.tr.dataset !== 'rbds' && r.m.halves[0] && r.m.halves[1])
    for (const ae of [aStep, aContact]) {
      const dF = long.map((r) => ae.val(r.m.D) - ae.tru(r.truth))
      const dH = long.flatMap((r) => [0, 1].map((h) => ae.val(r.m.halves[h]) - ae.tru(r.halfTruth[h])))
      const bF = mean(dF)
      const sF = sd(dF)
      const sH = Math.sqrt(mean(dH.map((x) => (x - bF) ** 2)))
      const lf = med(long.map((r) => runningSpan(r.tr)).map(([a, b]) => b - a))
      const lh = lf / 2
      const c = Math.max(0, (sH ** 2 - sF ** 2) / (1 / lh - 1 / lf))
      const keep = Math.sqrt(Math.max(0, sF ** 2 - c / lf))
      const at = (sec: number) => 2 * Math.sqrt(keep ** 2 + c / sec)
      P(`| ${ae.name} | ${long.length} | ${f1(sF)}% | ${f1(sH)}% | ${f1(keep)}% | ${f1(at(30))}%・${f1(at(60))}%・${f1(at(600))}% |`)
    }
    P('')
    P('参考：腰のスマホ（sim/result-phone-side.md）で見分けられる左右差は、1歩の時間 約4〜5%・有効接地時間 約6〜10%。健康な人の本当の左右差は 1〜2% ほど（同じファイルの ②）。', '')

    // ⑤ 限界
    P('## ⑤ 限界', '')
    P(
      '- 本当の接地は床反力（RBDS・Van Hooren。50N を越えた間）と、Riglet の記録の中の接地のイベント（Riglet はトレッドミルの力の板の値がすべて0で、イベントの作り方は確かめていない）。D は足首の動きと膝の角度から決めるので、人によるかたよりがある（① の散らばり）',
      '- stance.ts の数字は、この実験の毎秒12.5コマで振って選んだ（区分の数 24・30・40、着地の線 0.03・0.04・0.06、区切りを直す回数 2・3）。どれも接地の割合の変化の向きは 75〜83% で、40・0.04・2 から変えなかった',
      '- 仮想のスマホの骨格は、本当の3次元の点を映して、ぶれ・奥の脚の寄せ・左右の名前の取り違えを足したもの。骨格の推定の、足や膝の点の実際のずれ、速い脚のぼやけ（シャッターの間の動き）、服や靴での違いは入っていない。奥の脚の点の寄り方（3割）は決めた仮の値で、実機の奥の脚がこれより悪ければ、奥の脚の接地時間と左右差は ③④ より悪くなる',
      '- 研究データの走りは30〜60秒、一定の速さのトレッドミル。重ねる測り方は、同じ速さ・同じ走り方が続くことを前提にしている。速さやピッチを変えた直後、アプリの間引き（10秒のうち3秒だけ骨格を取る）のあいだは、重ねられる周が少ない',
      '- 足の点の高さ（A・B・C）がうまくいかなかったわけ：スマホが床より上（80cm）にあるので、足が横へ数cm動くだけで、画面では床から浮いたのと同じくらい上下する。手前の足は、浮いている終わりのほうが接地しているときより画面の下に映った（探索で見た RBDS の1本、時速9km）',
      '- 健康な人の本当の左右差は小さく、大きい左右差（片脚をかばう走り）を測れるかは、ここでは確かめられない',
      '',
    )
    if (OUT) writeFileSync(OUT, lines.join('\n'))
  })
})
