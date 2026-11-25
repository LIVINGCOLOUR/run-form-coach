// 仮想実験（腰スマホで左右の差が見えるか。src/modes/phone/side.ts の sideSteps）
//   腰に付けたスマホ1台で、1歩ずつ左右の足を見分け、左右ごとの1歩の時間・有効接地時間・着地の山を出せるか（記録だけの項目）を、研究データで確かめる。
//   研究データの骨盤の印から「腰に付けたスマホが出すはずの値」を作り（sim/phone-data.ts。作り方は sim/phone.sim.ts と同じ）、アプリのコードそのもの（side.ts）に通して、
//   床反力と足の印から出した、左右ごとの正解と比べる。
//   データ：RBDS（Fukuchi 2017、28人 × 秒速 2.5・3.5・4.5m、各30秒、印 150Hz・床反力 300Hz）と Van Hooren 2024（19人 × 5つの速さ、一定の速さの区間 最大60秒、
//     印 100Hz・床反力 1000Hz）。どちらも床反力は左右の足を分けない（RBDS は1枚の板。Van Hooren の2枚の板も、走りでは片方にほぼ全部の接地が乗っていた〔2026-11-25 に確かめた〕）ので、
//     接地ごとにどちらの足かは、接地の真ん中のときに低いほうの足（かかと・つま先の印）で決める（sim/landing-data.ts と同じ考え。高さの差が 20mm より小さい接地は使わない）
//   ① 左右の見分け：窓（4秒）が出せた割合、1歩ずつ当たった割合、左右が入れ替わった走り
//   ② 本当の左右差の大きさ（健康な人のふつうの走り）
//   ③ 測った左右差と本当の左右差：かたより・誤差・走りどうしの相関・向きが合った割合
//   ④ ぶれ：同じ走りの前半と後半の差から、測る長さを延ばせば減る分と、延ばしても残る分に分ける。見分けられるいちばん小さい左右差
//   ⑤ 付け方：腰の真ん中から横へずらすと、左右差がどれだけ作られてしまうか
//   ⑥ 限界
// 動かし方：RBDS_DIR=… VH_DIR=… npx vitest run --config sim/vitest.config.ts sim/phone-side.sim.ts（結果は sim/result-phone-side.md。数分）
//   VH_DIR がなければ Van Hooren は飛ばす。試しに少ない人数で流す：PHONE_SIDE_MAX=3（結果の置き場所は SIM_OUT で変えられる。試しの流しでは書き換えない）
//   side.ts の数字を振って試す：PHONE_SIDE_SET=late=0.4,minAgree=0.7（試しの流しと同じく、結果のファイルは書き換えない）
import { expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readC3DFull } from './landing-data'
import { marker, table, type V3 } from './rbds'
import {
  butter, deviceToBody, forcesFrom, loadForces, loadPelvisRun, mul, pelvisFromMarkers, rotX, rotY, rotZ, smoothRun, virtualPhone,
  type Forces, type Mat, type PelvisMarker, type PhoneOpts, type Place, type SmoothRun,
} from './phone-data'
import { rng } from './camera'
import { SIDE } from '../src/modes/phone/params'
import { asymPct, sideSteps, type SideStep } from '../src/modes/phone/side'
import { medianOf } from '../src/modes/phone/sink'
import type { PhoneMeasure } from '../src/modes/phone/signal'

const RBDS = process.env.RBDS_DIR
const VH = process.env.VH_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-phone-side.md'
const MAX = Number(process.env.PHONE_SIDE_MAX ?? 0)
const SET = process.env.PHONE_SIDE_SET
if (SET)
  for (const kv of SET.split(',')) {
    const [k, v] = kv.split('=')
    if (!(k in SIDE)) throw new Error(`SIDE に ${k} はありません`)
    ;(SIDE as Record<string, number>)[k] = Number(v)
  }

// ---- 仮想のスマホの決めごと（sim/phone.sim.ts と同じ。理由はそちらの CUT・NOISE・BASE・BACK の説明） ----
const CUT = 15
const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
const BASE = deviceToBody([90, 0, -90])
const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } }
const PELVIS4: PelvisMarker[] = ['R.ASIS', 'L.ASIS', 'R.PSIS', 'L.PSIS']
const WIN = 4 // アプリの窓（PHONE.window）と同じ長さで、重ねずに切る
const TH = 20 // 足の高さの差（mm）がこれより小さい接地は、どちらの足か決めない

// 付け方（⑤）。RBDS は腸骨稜の印があるので、腰の後ろの横・真横も作れる
interface Variant {
  key: string
  name: string
  place: Place
  M: (r: () => number) => Mat
  rbdsOnly: boolean
}
const tilted = (r: () => number) => mul(mul(rotZ((r() * 2 - 1) * 20), mul(rotY((r() * 2 - 1) * 20), rotX((r() * 2 - 1) * 20))), BASE)
const VARIANTS: Variant[] = [
  { key: 'tilt', name: '向きを乱数で回す（前後・左右・ひねり ±20°）', place: BACK, M: tilted, rbdsOnly: false },
  { key: 'flip', name: '逆さに付ける（180° 回す）', place: BACK, M: () => mul(rotX(180), BASE), rbdsOnly: false },
  { key: 'right3', name: '右へ 3cm', place: { ...BACK, off: [0, -0.03, 0] }, M: () => BASE, rbdsOnly: false },
  { key: 'right6', name: '右へ 6cm', place: { ...BACK, off: [0, -0.06, 0] }, M: () => BASE, rbdsOnly: false },
  { key: 'backR', name: '右後ろ（右の PSIS と右の腸骨稜の間）', place: { w: { 'R.PSIS': 0.5, 'R.Iliac.Crest': 0.5 } }, M: () => BASE, rbdsOnly: true },
  { key: 'sideR', name: '右の横（右の腸骨稜）', place: { w: { 'R.Iliac.Crest': 1 } }, M: () => BASE, rbdsOnly: true },
]

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
const sd = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
const rms = (a: number[]) => Math.sqrt(mean(a.map((x) => x * x)))
const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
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
const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const sg = (x: number, d: number) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(d) : '-')
const pc = (k: number, n: number) => (n ? `${Math.round((100 * k) / n)}%（${k}/${n}）` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

// ---- 1本の走り（どのデータでも同じ形にする） ----

interface Contact {
  on: number
  off: number
  side: 'R' | 'L' | null
  eff: number // 上下の力が体重を上回る時間（秒）
  peak: number // 上下の力の山 ÷ 体重
}
interface Run {
  set: 'RBDS' | 'VH'
  id: string
  cond: string // 速さ
  sm: SmoothRun
  contacts: Contact[]
  from: number // スマホの値を読み取る区間（秒）
  to: number
  seed: number
}

function contactsOf(F: Forces, low: (side: 'R' | 'L', t: number) => number): Contact[] {
  return F.contacts.map((c) => {
    const mid = (c.on + c.off) / 2
    const r = low('R', mid)
    const l = low('L', mid)
    let eff = 0
    let peak = 0
    for (let j = Math.ceil(c.on * F.rate); j + 1 <= Math.floor(c.off * F.rate); j++) {
      const a = F.fz[j] - F.bw
      const b = F.fz[j + 1] - F.bw
      eff += a > 0 && b > 0 ? 1 : a > 0 && b <= 0 ? a / (a - b) : a <= 0 && b > 0 ? b / (b - a) : 0
      peak = Math.max(peak, F.fz[j] / F.bw)
    }
    return { on: c.on, off: c.off, side: Number.isFinite(r) && Number.isFinite(l) && Math.abs(r - l) > TH ? (r < l ? 'R' : 'L') : null, eff: eff / F.rate, peak }
  })
}

// 足のいちばん低い印の高さ（mm）。見えている印だけで
const lowest = (ps: V3[][], f: number) => {
  const ys = ps.map((p) => p[Math.max(0, Math.min(p.length - 1, f))]?.[1]).filter((y): y is number => Number.isFinite(y))
  return ys.length ? Math.min(...ys) : NaN
}

function rbdsRuns(): { runs: Run[]; skipped: string[] } {
  const runs: Run[] = []
  const skipped: string[] = []
  if (!RBDS) return { runs, skipped }
  const SPEEDS = ['25', '35', '45']
  const have = (id: string, sp: string) => existsSync(join(RBDS, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const file = (id: string, sp: string) => readFileSync(join(RBDS, `${id}runT${sp}forces.txt`))
  // sim/phone.sim.ts と同じ人を使う：3つの速さがそろい、速さのちがうファイルの中身が同じでない人
  let ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(file(id, '25').equals(file(id, '35')) || file(id, '35').equals(file(id, '45')) || file(id, '25').equals(file(id, '45'))))
  if (MAX > 0) ids = ids.slice(0, MAX)
  for (const id of ids)
    for (const sp of SPEEDS) {
      try {
        const run = loadPelvisRun(RBDS, id, sp)
        const F = loadForces(RBDS, id, sp)
        const t = table(join(RBDS, `${id}runT${sp}markers.txt`))
        const feet = { R: ['R.Heel.Bottom', 'R.MT1', 'R.MT5'].map((n) => marker(t, n)), L: ['L.Heel.Bottom', 'L.MT1', 'L.MT5'].map((n) => marker(t, n)) }
        const contacts = contactsOf(F, (s, tt) => lowest(feet[s], Math.round(tt * run.fps)))
        runs.push({ set: 'RBDS', id, cond: `秒速${Number(sp) / 10}m`, sm: smoothRun(run, CUT), contacts, from: 0.05, to: Infinity, seed: Number(id.slice(4)) * 10 + SPEEDS.indexOf(sp) + 1 })
      } catch (e) {
        skipped.push(`${id} ${sp}：${(e as Error).message}`)
      }
    }
  return { runs, skipped }
}

// Van Hooren：一定の速さの区間の切り出しは sim/phone-change.sim.ts と同じ決まり（ベルトの速さの真ん中から ±3% のいちばん長い続きの、両端2秒を落とした最後の60秒）
const VH_CONDS: [string, RegExp][] = [
  ['秒速2.78m', /^Sub_(\d+)_278ms\.c3d$/i],
  ['秒速3.0m', /^Sub_(\d+)_3ms\.c3d$/i],
  ['秒速3.33m', /^Sub_(\d+)_333(ms)?\.c3d$/i],
  ['秒速4.0m', /^Sub_(\d+)_4ms\.c3d$/i],
  ['秒速5.0m', /^Sub_(\d+)_5ms\.c3d$/i],
]
const VH_SKIP = new Set(['Sub_06_278ms', 'Sub_12_4ms', 'Sub_18_5ms']) // 印が欠ける（README.txt）
const VHM = ['RASIS', 'LASIS', 'RPSIS', 'LPSIS', 'RHEE', 'LHEE', 'RMT2', 'LMT2']
const FORCE_CH = ['Force.Fx1', 'Force.Fy1', 'Force.Fz1', 'Force.Fx2', 'Force.Fy2', 'Force.Fz2']
const toRbds = (p: V3): V3 => [-p[1], p[2], -p[0]] // ファイル（Z 上、−Y 前、−X 右）→ RBDS の座標（X 前・Y 上・Z 右）
const okV = (p: V3 | undefined) => !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])

function vhRun(path: string, subj: number, cond: string, k: number): Run | string {
  const c = readC3DFull(path, VHM, FORCE_CH)
  const M: Record<string, V3[]> = {}
  for (const n of VHM) {
    const p = c.point(n)
    if (!p) return `${n} がない`
    M[n] = p.map(toRbds)
  }
  const fps = c.rate
  const per = Math.round(c.analogRate / fps)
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
  const beltS = belt.map((_, s) => medianOf(belt.slice(Math.max(0, s - 2), s + 3)))
  const top = medianOf(beltS.filter((v) => Number.isFinite(v)).sort((a, b) => b - a).slice(0, 10))
  const plateau = medianOf(beltS.filter((v) => v >= 0.9 * top))
  let best = [0, 0]
  for (let s = 0, st = -1; s <= secs; s++) {
    const ok = s < secs && Math.abs(beltS[s] - plateau) <= 0.03 * plateau
    if (ok && st < 0) st = s
    if (!ok && st >= 0) {
      if (s - st > best[1] - best[0]) best = [st, s]
      st = -1
    }
  }
  const s1 = best[1] - 2
  const s0 = Math.max(best[0] + 2, s1 - 60)
  if (s1 - s0 < 30) return `決めた速さの区間が ${best[1] - best[0]} 秒しかない`
  const f0 = Math.max(0, (s0 - 2) * fps)
  const f1 = Math.min(c.frames, (s1 + 2) * fps)
  const cut = (n: string) => M[n].slice(f0, f1)
  const run = pelvisFromMarkers({ 'R.ASIS': cut('RASIS'), 'L.ASIS': cut('LASIS'), 'R.PSIS': cut('RPSIS'), 'L.PSIS': cut('LPSIS') }, fps, PELVIS4)
  const ch = (n: string) => {
    const x = c.analog(n)
    if (!x) throw new Error(`${n} がない`)
    return Array.from(x.slice(f0 * per, f1 * per))
  }
  const sum = (p: string, q2: string) => {
    const x = ch(p)
    const y = ch(q2)
    return butter(x.map((v, i) => v + y[i]), c.analogRate, 50)
  }
  let fz = sum('Force.Fz1', 'Force.Fz2')
  const big = [...fz].sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, Math.max(1, Math.floor(fz.length * 0.05)))
  if (mean(big) < 0) fz = fz.map((x) => -x)
  const fy = sum('Force.Fy1', 'Force.Fy2')
  const fxx = sum('Force.Fx1', 'Force.Fx2')
  const rmsOn = (x: number[]) => Math.sqrt(mean(x.filter((_, i) => fz[i] > 200).map((v) => v * v)))
  const [ap, ml] = rmsOn(fy) >= rmsOn(fxx) ? [fy, fxx] : [fxx, fy]
  const F = forcesFrom(fz, ap, ml, c.analogRate)
  const footOf = { R: [cut('RHEE'), cut('RMT2')], L: [cut('LHEE'), cut('LMT2')] }
  const contacts = contactsOf(F, (s, tt) => lowest(footOf[s], Math.round(tt * fps)))
  return { set: 'VH', id: `Sub_${String(subj).padStart(2, '0')}`, cond, sm: smoothRun(run, CUT), contacts, from: s0 - f0 / fps, to: s1 - f0 / fps, seed: 5000 + subj * 31 + k }
}

function vhRuns(): { runs: Run[]; skipped: string[] } {
  const runs: Run[] = []
  const skipped: string[] = []
  if (!VH) return { runs, skipped }
  const files = readdirSync(VH).sort()
  VH_CONDS.forEach(([cond, re], k) => {
    let n = 0
    for (const f of files) {
      const m = re.exec(f)
      if (!m) continue
      if (VH_SKIP.has(f.replace(/\.c3d$/i, ''))) {
        skipped.push(`${f}：印が欠ける（README.txt）`)
        continue
      }
      if (MAX > 0 && n >= MAX) break
      n++
      try {
        const r = vhRun(join(VH, f), Number(m[1]), cond, k)
        if (typeof r === 'string') skipped.push(`${f}：${r}`)
        else runs.push(r)
      } catch (e) {
        skipped.push(`${f}：${(e as Error).message}`)
      }
    }
  })
  return { runs, skipped }
}

// ---- アプリに通す ----

// 1つの接地の、測った値と正解
interface Pair {
  t: number // 接地の真ん中（測った値の時刻）
  side: 'R' | 'L' // アプリの見分け
  truth: 'R' | 'L' | null
  stepMs: number // 測った値：接地の真ん中から次の接地の真ん中まで
  effMs: number
  peakG: number
  landStep: number | null // 測った着地（1g を横切ったところ）から次の着地まで（ms）。記録には使わないもの
  tStepMid: number | null // 正解：その接地の真ん中から次の接地の真ん中まで（ms）
  tStepIC: number | null // 正解：その接地の着地から次の着地まで（ms）
  tEff: number // 正解：上下の力が体重を上回る時間（ms）
  tContact: number // 正解：接地時間（ms）
  tPeak: number // 正解：上下の力の山 ÷ 体重
}
interface Measured {
  pairs: Pair[]
  windows: number
  okWindows: number
  unmatched: number // 正解の接地に合わなかった、測った接地
}

function measure(ms: PhoneMeasure[], contacts: Contact[]): Measured {
  const pairs: Pair[] = []
  let windows = 0
  let okWindows = 0
  let unmatched = 0
  for (let t0 = ms[0].t; t0 + WIN <= ms[ms.length - 1].t; t0 += WIN) {
    windows++
    const r = sideSteps(ms.filter((m) => m.t >= t0 && m.t < t0 + WIN))
    if (!r) continue
    okWindows++
    r.steps.forEach((s: SideStep, i) => {
      const k = contacts.findIndex((c) => s.t >= c.on - 0.03 && s.t <= c.off + 0.03)
      if (k < 0 || k + 1 >= contacts.length) {
        unmatched++
        return
      }
      const c = contacts[k]
      const n = contacts[k + 1]
      const nx = r.steps[i + 1]
      pairs.push({
        t: s.t, side: s.side, truth: c.side, stepMs: s.stepMs!, effMs: s.effMs, peakG: s.peakG,
        landStep: s.land !== null && nx && nx.land !== null ? (nx.land - s.land) * 1000 : null,
        tStepMid: n.on - c.on < 0.6 ? (((n.on + n.off) - (c.on + c.off)) / 2) * 1000 : null,
        tStepIC: n.on - c.on < 0.6 ? (n.on - c.on) * 1000 : null,
        tEff: c.eff * 1000, tContact: (c.off - c.on) * 1000, tPeak: c.peak,
      })
    })
  }
  return { pairs, windows, okWindows, unmatched }
}

// 左右差の指数（%）を、接地の並びから出す。side：左右を決めるのに使う（アプリの見分け か 正解）
type Key = 'stepMs' | 'effMs' | 'peakG' | 'landStep' | 'tStepMid' | 'tStepIC' | 'tEff' | 'tContact' | 'tPeak'
function si(ps: Pair[], key: Key, by: 'side' | 'truth'): number {
  const v = (s: 'L' | 'R') => ps.filter((p) => p[by] === s && p[key] !== null && Number.isFinite(p[key] as number)).map((p) => p[key] as number)
  const L = v('L')
  const R = v('R')
  return L.length >= 3 && R.length >= 3 ? asymPct(mean(L), mean(R)) ?? NaN : NaN
}

interface RunOut {
  run: Run
  m: Measured
  acc: number // 1歩ずつの見分けが正解と合った割合（正解の分かる接地だけ）
  half: [Pair[], Pair[]]
}
const labelled = (ps: Pair[]) => ps.filter((p) => p.truth !== null)
const accOf = (ps: Pair[]) => {
  const l = labelled(ps)
  return l.length ? l.filter((p) => p.side === p.truth).length / l.length : NaN
}

// 比べる組（測った値 ↔ 正解）
const COMPARE: { key: string; e: Key; t: Key; name: string; truth: string }[] = [
  { key: 'step', e: 'stepMs', t: 'tStepMid', name: '1歩の時間（stepL・stepR：接地の真ん中から次の真ん中）', truth: '同じ決め方（床反力の接地の真ん中から、次の接地の真ん中）' },
  { key: 'stepIC', e: 'stepMs', t: 'tStepIC', name: '1歩の時間（上と同じ測った値）', truth: 'ふつうの1歩の時間（着地から次の着地）' },
  { key: 'land', e: 'landStep', t: 'tStepIC', name: '着地（1g を横切ったところ）から次の着地（記録には使わない）', truth: 'ふつうの1歩の時間（着地から次の着地）' },
  { key: 'eff', e: 'effMs', t: 'tEff', name: '有効接地時間（effL・effR）', truth: '上下の力が体重を上回る時間' },
  { key: 'effCt', e: 'effMs', t: 'tContact', name: '有効接地時間（上と同じ測った値）', truth: '本当の接地時間（上下の力 > 50N）' },
  { key: 'peak', e: 'peakG', t: 'tPeak', name: '着地の山（peakL・peakR。腰の点の加速度）', truth: '上下の力の山 ÷ 体重（重心）' },
]

it('腰スマホで左右の差が見えるか、研究データで確かめる', () => {
  say('# 腰スマホで左右の差が見えるか（仮想実験 sim/phone-side.sim.ts）')
  say()
  say('研究データの骨盤の印から「腰に付けたスマホが出すはずの値」を作り（sim/phone-data.ts）、アプリのコードそのもの（src/modes/phone/side.ts の sideSteps）に通して、' +
    '1歩ずつの左右の見分けと、左右ごとの値の差（左右差の指数＝(左 − 右) ÷ 左右の平均 × 100）を、床反力と足の印から出した正解と比べた。' +
    '左右差は記録だけの項目で、声・判定・画面には使っていない。作り方は sim/phone-data.ts とこのファイルの先頭。')
  say()
  const rb = rbdsRuns()
  const vh = vhRuns()
  const runs = [...rb.runs, ...vh.runs]
  if (!runs.length) {
    say('（RBDS_DIR も VH_DIR もないので飛ばした）')
    console.log(lines.join('\n'))
    return
  }
  // 基本の付け方で通す
  const outs: RunOut[] = runs.map((run) => {
    const v = virtualPhone(run.sm, BACK, BASE, { ...NOISE, from: run.from, to: run.to, seed: run.seed })
    const m = measure(v.ms, run.contacts)
    const mid = (m.pairs[0]?.t + m.pairs[m.pairs.length - 1]?.t) / 2
    return { run, m, acc: accOf(m.pairs), half: [m.pairs.filter((p) => p.t < mid), m.pairs.filter((p) => p.t >= mid)] }
  })
  const sets = [...new Set(outs.map((o) => o.run.set))]
  const conds = (s: string) => [...new Set(outs.filter((o) => o.run.set === s).map((o) => o.run.cond))]
  const nameOf = (s: string) => (s === 'RBDS' ? 'RBDS（Fukuchi 2017）' : 'Van Hooren 2024')

  say(`使った走り：${sets.map((s) => `${nameOf(s)} ${outs.filter((o) => o.run.set === s).length} 本（${new Set(outs.filter((o) => o.run.set === s).map((o) => o.run.id)).size} 人、${conds(s).join('・')}）`).join('、')}。` +
    (MAX > 0 ? `**試しの流し（PHONE_SIDE_MAX=${MAX}）。**` : '') +
    (SET ? `**数字を振った試しの流し（PHONE_SIDE_SET=${SET}）。**` : '') +
    ([...rb.skipped, ...vh.skipped].length ? `使えなかった走り：${[...rb.skipped, ...vh.skipped].join('、')}。` : ''))
  say()
  say(`仮想のスマホは sim/phone.sim.ts と同じ（腰の後ろの真ん中、縦向き・画面を後ろ、フィルタ ${CUT}Hz、毎秒60コマ、実機なみの雑音）。` +
    `アプリの窓と同じ ${WIN} 秒ずつに、重ねずに切って sideSteps に通し、出せた窓の接地を、その接地の真ん中が入る床反力の接地に合わせた。` +
    `どちらの足の接地かの正解は、床反力の接地の真ん中のときに低いほうの足（かかと・つま先の印のいちばん低いもの）。足の高さの差が ${TH}mm より小さい接地は正解なしにした。` +
    `side.ts の数字：late ${SIDE.late}・minAgree ${SIDE.minAgree}・minPerSide ${SIDE.minPerSide}・cutTol ${SIDE.cutTol}。`)
  say()
  const noTruth = outs.reduce((s, o) => s + o.run.contacts.filter((c) => c.side === null).length, 0)
  const allC = outs.reduce((s, o) => s + o.run.contacts.length, 0)
  say(`- 正解の接地 ${allC} 回のうち、どちらの足か決められなかった接地：${noTruth}（${fx((noTruth / allC) * 100, 1)}%）。合わせた先がない測った接地：${outs.reduce((s, o) => s + o.m.unmatched, 0)}`)
  {
    // 正解の左右が交互になっているか（足の印での決め方の確かめ）
    let alt = 0
    let pairsN = 0
    for (const o of outs)
      for (let k = 0; k + 1 < o.run.contacts.length; k++) {
        const a = o.run.contacts[k].side
        const b = o.run.contacts[k + 1].side
        if (a && b) {
          pairsN++
          if (a !== b) alt++
        }
      }
    say(`- 正解の左右が、となりの接地で入れ替わっていた割合：${fx((alt / pairsN) * 100, 2)}%（${alt}/${pairsN}。足の印での決め方の確かめ。100% に近いほど正しい）`)
    expect(alt / pairsN).toBeGreaterThan(0.97)
  }
  say()

  // ---- ① 左右の見分け ----
  say('## ① 左右の見分け')
  say()
  say('窓が出せた＝4秒の窓のうち sideSteps が値を出した割合（1歩の間隔がそろわない・見分けが交互の並びと合わない窓は出さない）。当たった＝正解の分かる接地のうち、アプリの左右が正解と同じだった割合。' +
    '1本ごとの当たりが 50% を下回った走りは、その人の骨盤のひねりの向きが、決まり（右の接地の真ん中から次の接地の真ん中までは上から見て左回り）と逆で、左右の名前がそっくり入れ替わったもの。')
  say()
  say('| データ | 速さ | 本 | 窓が出せた | 当たった（全部の接地） | 1本ごとの当たり 真ん中（いちばん低い） | 左右が入れ替わった走り | 当たりが 90% 未満の走り |')
  say('|---|---|---|---|---|---|---|---|')
  const row1 = (os: RunOut[], set: string, cond: string) => {
    const w = os.reduce((s, o) => s + o.m.windows, 0)
    const ok = os.reduce((s, o) => s + o.m.okWindows, 0)
    const lab = os.flatMap((o) => labelled(o.m.pairs))
    const accs = os.map((o) => o.acc).filter(Number.isFinite)
    say(`| ${set} | ${cond} | ${os.length} | ${pc(ok, w)} | ${pc(lab.filter((p) => p.side === p.truth).length, lab.length)} | ${fx(medianOf(accs) * 100, 1)}%（${fx(Math.min(...accs) * 100, 0)}%） | ${pc(accs.filter((a) => a < 0.5).length, accs.length)} | ${pc(accs.filter((a) => a < 0.9).length, accs.length)} |`)
  }
  for (const s of sets) {
    for (const c of conds(s)) row1(outs.filter((o) => o.run.set === s && o.run.cond === c), nameOf(s), c)
    row1(outs.filter((o) => o.run.set === s), nameOf(s), '全部')
  }
  const flipped = outs.filter((o) => o.acc < 0.5)
  const people = (os: RunOut[]) => [...new Set(os.map((o) => `${o.run.set} ${o.run.id}`))]
  say()
  say(`- 左右が入れ替わった走りの人：${flipped.length ? people(flipped).map((p) => `${p}（${flipped.filter((o) => `${o.run.set} ${o.run.id}` === p).map((o) => o.run.cond).join('・')}）`).join('、') : 'なし'}。` +
    'その人のほかの速さでも入れ替わっているかで、人の癖（いつも逆）か、速さで変わるかが分かる')
  const lowAcc = outs.filter((o) => o.acc >= 0.5 && o.acc < 0.9)
  say(`- 入れ替わってはいないが当たりが 90% 未満の走り：${lowAcc.length ? lowAcc.map((o) => `${o.run.set} ${o.run.id} ${o.run.cond}（${fx(o.acc * 100, 0)}%）`).join('、') : 'なし'}`)
  say()

  // ---- ② 本当の左右差 ----
  say('## ② 本当の左右差の大きさ（健康な人のふつうの走り）')
  say()
  say('正解の左右で分けた、1本ごとの左右差の指数（%、左 − 右）。大きさ＝符号を除いた値。どちらのデータも、けがのない人がトレッドミルを一定の速さで走ったもの。' +
    '参考：Garmin の「接地時間のバランス」は、左右どちらかが 50.7% 以内（指数で ±2.8% 以内）を「よい」、52.2% より大きい（指数で 8.8% より大きい）を「悪い」としている（Garmin の説明書）。')
  say()
  say('| データ | 正解 | 本 | 平均（向きつき） | 大きさの真ん中 | 大きさの 90% | いちばん大きい |')
  say('|---|---|---|---|---|---|---|')
  for (const s of sets)
    for (const [t, name] of [['tStepIC', '1歩の時間（着地から次の着地）'], ['tStepMid', '1歩の時間（接地の真ん中から次の真ん中）'], ['tContact', '接地時間'], ['tEff', '有効接地時間（力が体重を上回る時間）'], ['tPeak', '上下の力の山']] as [Key, string][]) {
      const xs = outs.filter((o) => o.run.set === s).map((o) => si(o.m.pairs, t, 'truth')).filter(Number.isFinite)
      const ab = xs.map(Math.abs)
      say(`| ${nameOf(s)} | ${name} | ${xs.length} | ${sg(mean(xs), 2)}% | ${fx(medianOf(ab), 2)}% | ${fx(q(ab, 0.9), 2)}% | ${fx(Math.max(...ab), 2)}% |`)
    }
  say()

  // ---- ③ 測った左右差と本当の左右差 ----
  say('## ③ 測った左右差と本当の左右差（1本ごと）')
  say()
  say('どちらも同じ接地の並び（出せた窓の接地）から出した。測った値はアプリの左右の見分けで分け（入れ替わった走りもそのまま。アプリが記録する値と同じ）、正解は正解の左右で分けた。' +
    'かたより＝測った − 正解の平均。誤差＝その二乗平均。相関＝走りどうしで、本当の左右差が大きい走りほど測った左右差も大きいか。' +
    '向きが合った＝本当の左右差の大きさが 2%（かっこは 4%）以上の走りのうち、測った左右差の向き（左右どちらが大きいか）が合った割合。')
  say()
  say('| 測った値 | 正解 | データ | 本 | かたより | 誤差 | 相関 | 向きが合った：2% 以上（4% 以上） | 入れ替わった走りを除いた誤差・相関 |')
  say('|---|---|---|---|---|---|---|---|---|')
  const stat: Record<string, { err: number; r: number; noise: number; lasting: number; truthSd: number }> = {}
  const stat3: Record<string, { err: number; r: number; dir4: string }> = {} // ③ の全部の走り
  for (const cp of COMPARE)
    for (const s of [...sets, '全部']) {
      const os = outs.filter((o) => s === '全部' || o.run.set === s)
      const ps = os.map((o) => [si(o.m.pairs, cp.e, 'side'), si(o.m.pairs, cp.t, 'truth'), o.acc] as const).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
      const e = ps.map((p) => p[0])
      const t = ps.map((p) => p[1])
      const d = e.map((x, i) => x - t[i])
      const dir = (th: number) => {
        const big = ps.filter((p) => Math.abs(p[1]) >= th)
        return pc(big.filter((p) => Math.sign(p[0]) === Math.sign(p[1])).length, big.length)
      }
      const ok = ps.filter((p) => p[2] >= 0.5)
      const okd = ok.map((p) => p[0] - p[1])
      if (s === '全部') stat3[cp.key] = { err: rms(d), r: corr(t, e), dir4: dir(4) }
      say(`| ${cp.name} | ${cp.truth} | ${s === '全部' ? '全部' : nameOf(s)} | ${ps.length} | ${sg(mean(d), 2)}% | ${fx(rms(d), 2)}% | ${fx(corr(t, e), 2)} | ${dir(2)}（${dir(4)}） | ${fx(rms(okd), 2)}%・${fx(corr(ok.map((p) => p[1]), ok.map((p) => p[0])), 2)} |`)
    }
  say()

  // ---- ④ ぶれ ----
  say('## ④ ぶれ：測る長さを延ばせば減る分と、延ばしても残る分')
  say()
  say('同じ走りを前半と後半に分け、前半と後半の「測った − 正解」の差から、測る長さを延ばせば減るぶれ（偶然のぶれ）を見積もった：半分の長さのぶれ ＝ 差のばらつき ÷ √2、' +
    '1本全部のぶれ ＝ その ÷ √2。1本全部の誤差のうち、偶然のぶれで説明できない分を、延ばしても残るずれ（その人・その付け方で決まったずれ）とした：√(誤差² − 1本全部のぶれ²)。' +
    '1分・10分のぶれは、1本の長さ（RBDS 約30秒・Van Hooren 約60秒のうち出せた窓）から、長さの平方根で割って出した。見分けられるいちばん小さい左右差は、' +
    '「1本ごとのずれ」と「その長さの偶然のぶれ」を合わせた大きさの2倍（それより大きい本当の左右差なら、測った値の向きがおおむね合う目安。95% の幅）。入れ替わった走りは除いた。')
  say()
  say('| 測った値 | データ | 本 | 1本の長さ（出せた窓） | 1本全部の偶然のぶれ | 延ばしても残るずれ | 1分の偶然のぶれ | 10分の偶然のぶれ | 見分けられる左右差：1分（10分） | 本当の左右差のばらつき（人と速さ） |')
  say('|---|---|---|---|---|---|---|---|---|---|')
  for (const cp of COMPARE.filter((c) => ['step', 'eff', 'peak', 'stepIC'].includes(c.key)))
    for (const s of sets) {
      const os = outs.filter((o) => o.run.set === s && o.acc >= 0.5)
      const rows = os.map((o) => {
        const d = (ps: Pair[]) => si(ps, cp.e, 'side') - si(ps, cp.t, 'truth')
        return { full: d(o.m.pairs), h: d(o.half[0]) - d(o.half[1]), sec: o.m.okWindows * WIN, truth: si(o.m.pairs, cp.t, 'truth') }
      }).filter((r) => Number.isFinite(r.full) && Number.isFinite(r.h))
      const halfSd = sd(rows.map((r) => r.h)) / Math.SQRT2
      const fullNoise = halfSd / Math.SQRT2
      const err = rms(rows.map((r) => r.full))
      const lasting = Math.sqrt(Math.max(0, err * err - fullNoise * fullNoise))
      const sec = medianOf(rows.map((r) => r.sec))
      const at = (T: number) => fullNoise * Math.sqrt(sec / T)
      const tSd = sd(rows.map((r) => r.truth))
      stat[`${cp.key}:${s}`] = { err, r: NaN, noise: fullNoise, lasting, truthSd: tSd }
      say(`| ${cp.name} | ${nameOf(s)} | ${rows.length} | ${fx(sec, 0)}秒 | ${fx(fullNoise, 2)}% | ${fx(lasting, 2)}% | ${fx(at(60), 2)}% | ${fx(at(600), 2)}% | ${fx(2 * Math.hypot(lasting, at(60)), 1)}%（${fx(2 * Math.hypot(lasting, at(600)), 1)}%） | ${fx(tSd, 2)}% |`)
    }
  say()

  // ---- ④の続き：同じ人の中の変化 ----
  say('### 同じ人が速さを変えたときの、左右差の変化')
  say()
  say('延ばしても残るずれが、その人で決まったもの（速さを変えても同じ）なら、同じ人の中の変化は、1本ごとの値より正しく追えるはず。同じ人のとなりの速さの組（RBDS 2.5→3.5・3.5→4.5m/s、Van Hooren 5つの速さのとなりどうし）で、' +
    '測った左右差の変化と本当の左右差の変化を比べた。誤差＝変化どうしの差の二乗平均。向きが合った＝本当の変化の大きさが 2% 以上の組のうち、測った変化の向きが合った割合。')
  say()
  say('| 測った値 | データ | 組 | 本当の変化の大きさ（真ん中） | 誤差 | 変化どうしの相関 | 向きが合った（本当の変化 2% 以上） |')
  say('|---|---|---|---|---|---|---|')
  const ORDER = ['秒速2.5m', '秒速3.5m', '秒速4.5m', '秒速2.78m', '秒速3.0m', '秒速3.33m', '秒速4.0m', '秒速5.0m']
  for (const cp of COMPARE.filter((c) => ['step', 'eff'].includes(c.key)))
    for (const s of sets) {
      const os = outs.filter((o) => o.run.set === s && o.acc >= 0.5)
      const ch: [number, number][] = []
      for (const id of new Set(os.map((o) => o.run.id))) {
        const mine = os.filter((o) => o.run.id === id).sort((a, b) => ORDER.indexOf(a.run.cond) - ORDER.indexOf(b.run.cond))
        for (let k = 0; k + 1 < mine.length; k++) {
          const de = si(mine[k + 1].m.pairs, cp.e, 'side') - si(mine[k].m.pairs, cp.e, 'side')
          const dt = si(mine[k + 1].m.pairs, cp.t, 'truth') - si(mine[k].m.pairs, cp.t, 'truth')
          if (Number.isFinite(de) && Number.isFinite(dt)) ch.push([de, dt])
        }
      }
      const big = ch.filter((c) => Math.abs(c[1]) >= 2)
      say(`| ${cp.name} | ${nameOf(s)} | ${ch.length} | ${fx(medianOf(ch.map((c) => Math.abs(c[1]))), 2)}% | ${fx(rms(ch.map((c) => c[0] - c[1])), 2)}% | ${fx(corr(ch.map((c) => c[1]), ch.map((c) => c[0])), 2)} | ${pc(big.filter((c) => Math.sign(c[0]) === Math.sign(c[1])).length, big.length)} |`)
    }
  say()

  // ---- ⑤ 付け方 ----
  say('## ⑤ 付け方：同じ走りで、付け方を変えると左右差がどれだけ動くか')
  say()
  say('同じ走り・同じ雑音で、付け方だけを変えて通し、基本の付け方（腰の後ろの真ん中）の測った左右差からの動きを見た。横へずらすと、骨盤の左右の傾き（片足の接地ごとに逆へ傾く）で、' +
    '付けた点の上下の動きが左右の接地で変わるので、本当はない左右差が測った値に足される見込み（推測。ここで確かめる）。腰の後ろの横・真横は、腸骨稜の印がある RBDS だけ。')
  say()
  say('| 付け方 | データ | 本 | 見分けが当たった | 1歩の時間の左右差の動き：平均（ばらつき） | 有効接地時間の左右差の動き | 着地の山の左右差の動き |')
  say('|---|---|---|---|---|---|---|')
  for (const vr of VARIANTS)
    for (const s of sets) {
      if (vr.rbdsOnly && s !== 'RBDS') continue
      const os = outs.filter((o) => o.run.set === s)
      const r = rng(77).u
      const dd: Record<string, number[]> = { stepMs: [], effMs: [], peakG: [] }
      let hit = 0
      let lab = 0
      for (const o of os) {
        const v = virtualPhone(o.run.sm, vr.place, vr.M(r), { ...NOISE, from: o.run.from, to: o.run.to, seed: o.run.seed })
        const m = measure(v.ms, o.run.contacts)
        const l = labelled(m.pairs)
        lab += l.length
        hit += l.filter((p) => p.side === p.truth).length
        for (const k of ['stepMs', 'effMs', 'peakG'] as Key[]) {
          const x = si(m.pairs, k, 'side') - si(o.m.pairs, k, 'side')
          if (Number.isFinite(x)) dd[k].push(x)
        }
      }
      const cell = (xs: number[]) => `${sg(mean(xs), 2)}%（${fx(sd(xs), 2)}）`
      say(`| ${vr.name} | ${nameOf(s)} | ${os.length} | ${pc(hit, lab)} | ${cell(dd.stepMs)} | ${cell(dd.effMs)} | ${cell(dd.peakG)} |`)
    }
  say()

  // ---- まとめ（先頭に入れる） ----
  const sum: string[] = []
  const all = outs.flatMap((o) => labelled(o.m.pairs))
  const w = outs.reduce((s, o) => s + o.m.windows, 0)
  const okw = outs.reduce((s, o) => s + o.m.okWindows, 0)
  sum.push('## まとめ')
  sum.push('')
  sum.push(`- 左右の見分け：4秒の窓の ${fx((okw / w) * 100, 0)}% で値を出し、正解の分かる接地の ${fx((all.filter((p) => p.side === p.truth).length / all.length) * 100, 1)}% で左右が当たった。` +
    `左右がそっくり入れ替わった走りは ${flipped.length} / ${outs.length} 本（${people(flipped).length} 人）。くわしくは ①`)
  for (const [k, name] of [['step', '1歩の時間'], ['eff', '有効接地時間'], ['peak', '着地の山']]) {
    const a = stat3[k]
    if (!a) continue
    sum.push(`- ${name}の左右差（1本ごと）：誤差 ${fx(a.err, 2)}%・走りどうしの相関 ${fx(a.r, 2)}・本当の左右差が 4% 以上の走りで向きが合った ${a.dir4}（③）。` +
      sets.map((s) => {
        const st = stat[`${k}:${s}`]
        return st ? `${nameOf(s)}：延ばしても残るずれ ${fx(st.lasting, 2)}%・10分で見分けられる左右差 約 ${fx(2 * st.lasting, 1)}%・本当の左右差の人と速さのばらつき ${fx(st.truthSd, 2)}%` : ''
      }).filter(Boolean).join('、') + '（④）')
  }
  {
    const ab = (key: Key) => medianOf(outs.map((o) => Math.abs(si(o.m.pairs, key, 'truth'))).filter(Number.isFinite))
    sum.push(`- 本当の左右差（健康な人のふつうの走り、大きさの真ん中）：1歩の時間 ${fx(ab('tStepIC'), 1)}%・接地時間 ${fx(ab('tContact'), 1)}%・有効接地時間 ${fx(ab('tEff'), 1)}%（②）。` +
      '測れる大きさ（上）は、ふつうの人の左右差より大きい')
  }
  sum.push('')
  lines.splice(4, 0, ...sum)

  say('## ⑥ 限界')
  say()
  say('- 仮想のスマホは、骨盤の印を 15Hz でならしてから作ったもの。着地の衝撃の鋭い山・ベルトの中のスマホの揺れ・ゆるさは入っていない。手で作った模擬データ（side.test.ts）では、' +
    '着地の衝撃の山を入れると、左右の差がなくても1分の左右差の指数が 1歩の時間で ±0.7%・有効接地時間で ±1.4% ほどぶれた（かたよりはなし）。実機のぶれはここより大きい見込み')
  say('- どちらのデータも、けがのない人がトレッドミルを一定の速さで走ったもの。本当の左右差が小さいので、大きい左右差（片脚をかばう走り）を測れるかは、ここでは確かめられない。' +
    '外の道（傾き・カーブ）では、骨盤のひねりの向きや左右の接地が変わる')
  say('- 左右の見分けは、骨盤のひねりの向きだけに頼っている。向きが決まりと逆の人では、左右の名前がそっくり入れ替わる（差の大きさは変わらない）。本人の向きは、' +
    '足首のセンサー（左右が分かる）と同時に付けた走りで1回確かめれば決まる')
  say('- 正解の左右は、足の印の高さで決めた。どちらのデータも床反力は左右を分けないので、左右ごとの力（力積・力の山）の本当の左右差は、接地ごとの力を足の左右に振り分けて出した')
  say()
  console.log(lines.join('\n'))
  if ((MAX > 0 || SET) && !process.env.SIM_OUT) return console.log(`（試しの流しなので、${OUT} は書き換えていない）`)
  writeFileSync(OUT, lines.join('\n') + '\n')
})
