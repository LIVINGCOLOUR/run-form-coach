// 実機の確かめ（腰スマホの左右差の「大きさ」が、両足首のセンサーとどれだけ合うか。src/modes/phone/side.ts の sideSteps）
//   走っている途中に「左右を意識して」と声をかける前に、腰のスマホ1台で出す左右差の指数（(左 − 右) ÷ 左右の平均 × 100）の大きさが、
//   同じ走りで両足首に付けたセンサー（左右が分かる。sensor/contact.ts の StepDetector）から出した左右差とどれだけ合うかを見る。
//   左右の名前が合うことは sim/result-phone-axes.md の ⑤（直したあと 95〜99.6%）で確かめてある。ここは「大きさ」と「向き（どちらが長いか）」。
//   ① 走り全体・30秒ごと・60秒ごとの左右差：スマホ と 足首 のかたより・差のばらつき・窓どうしの相関・向きが合った割合（足首の左右差が 2・4・6% より大きい窓）
//   ② 足首で見た、この走りたちの左右差のふつうの大きさ（声の線を決めるときの材料）。窓の中の歩の数から出した偶然のぶれも並べる
//   ③ わざと崩した区間（トレッドミルの drill の記録の区間）。左右をわざと崩した区間はない
// 比べるもの：
//   1歩の時間：スマホは接地の真ん中から次の接地の真ん中（side.ts の stepMs）。足首は同じ決め方（着地と離地の真ん中から、次の反対の足の真ん中）と、
//     ふつうの決め方（着地から次の反対の足の着地）
//   接地：スマホは有効接地時間（上下の加速度が 1g を上回る時間。effMs）、足首は接地時間（着地〜離地）。**決め方が違う**ので、大きさが同じになる保証はない
//   着地の山（peakG）は、足首に比べるものがないので見ない
//   「足首の名前で分けたスマホの値」も出す：スマホの値を、足首の左右（その接地の真ん中が、どちらの足首の接地の中か）で分け直したもの。
//     左右の名前の取り違えによる差と、値そのもののずれを分けるため
// 記録の読み方は sim/phone-axes.sim.ts の ⑤ と同じ（足首の接地の見つけ方と、センサーの時計をスマホの時計に直すやり方〔届いた時刻との差の下側 5%、60 秒ごと〕は
//   そこから写した）。前の決まりで書いた記録は axes.ts の currentPhoneLog・currentSensorWaist でいまの決まりにそろえる。side.ts の数字（SIDE）はアプリのまま
//   （minAgree 0.8 で出せない窓は使わない）。スマホの窓はアプリと同じ 4 秒を重ねずに切り、走っている窓（estimate と isRunning、ピッチ 140 以上）だけ使う
// 動かし方：npx vitest run --config sim/vitest.config.ts sim/phone-side-real.sim.ts（結果は sim/result-phone-side-real.md。1分ほど）
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。結果の置き場所は SIM_OUT
//   使う記録：腰のスマホの生の値と、両足首のセンサーがそろった走り（スマホ版の記録と同じ名前のセンサーの記録、または腰の生の値 waistRaw のあるセンサーランの記録）
import { expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { estimate, isRunning, type PhoneMeasure } from '../src/modes/phone/signal'
import { asymPct, sideSteps, type Side } from '../src/modes/phone/side'
import { PHONE, SIDE } from '../src/modes/phone/params'
import { currentPhoneLog, currentSensorWaist } from '../src/modes/phone/axes'
import { decodeBlock } from '../src/modes/sensor/log'
import { StepDetector } from '../src/modes/sensor/contact'

const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const OUT = process.env.SIM_OUT ?? 'sim/result-phone-side-real.md'

type V3 = [number, number, number]
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const sd = (xs: number[]) => {
  if (xs.length < 2) return NaN
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
}
const quant = (xs: number[], q: number) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN
}
const median = (xs: number[]) => quant(xs, 0.5)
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
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : NaN
}
const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '–')
const sg = (x: number, d = 2) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(d)}` : '–')
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

// ---- 記録 ----
type Stance = [number, number] // 足首の接地（着地・離地。スマホの時計、秒）
interface Run {
  name: string
  where: string
  path: string
  ms: PhoneMeasure[] // いまの決まりにそろえた腰のスマホの値
  ankle: { L: Stance[]; R: Stance[] } // 時計は直線で合わせた（line。下の ankleStance）
  ankleBin: { L: Stance[]; R: Stance[] } // 時計は 60 秒ごとに合わせた（bin。phone-axes.sim.ts と同じ）
  clock: { L: Clock; R: Clock }
  sections: { kind: string; name: string; t0: number; t1: number }[] // わざと崩した区間など（スマホの時計、秒）
}

function rowsToMs(rows: (number | null)[][], cols: readonly string[]): PhoneMeasure[] {
  const [it, ix, iy, iz, gx, gy, gz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  const out: PhoneMeasure[] = []
  for (const r of rows) {
    const t = num(r[it])
    const ax = num(r[ix])
    const ay = num(r[iy])
    const az = num(r[iz])
    if (t === undefined || ax === undefined || ay === undefined || az === undefined) continue
    const m: PhoneMeasure = { t, ax, ay, az }
    const w = [num(r[gx]), num(r[gy]), num(r[gz])]
    if (w.every((x) => x !== undefined)) [m.gx, m.gy, m.gz] = w as number[]
    out.push(m)
  }
  return out.sort((a, b) => a.t - b.t)
}

// 足首のセンサーの接地（見つけ方は sim/phone-axes.sim.ts の ankleStance と同じ）。時刻はセンサーの時計 → スマホの時計：
//   bin：ブロックの届いた時刻とセンサーの時刻の差の下側 5%（60 秒ごと）を足す（phone-axes.sim.ts と同じ）
//   line：その 60 秒ごとの値に直線を当てはめ（最小二乗）、直線の値を足す
// 届いた時刻は記録に 0.01 秒きざみで残っているので、60 秒ごとの値は 10ms ずつ跳ぶ（2本の記録で確かめた）。左と右のセンサーで跳ぶ時がずれると、
// 左 → 右の1歩の時間と右 → 左の1歩の時間に逆向きに 10ms ずつ足され、1歩の時間の左右差が約 6% 動く。接地時間（同じセンサーの着地〜離地）は動かない。
// センサーの時計はスマホの時計より 30 分で 30〜40ms 遅れていった（ほぼ一定の速さ）ので、直線で表せる見込み
type Align = 'bin' | 'line'
interface Clock {
  bins: Map<number, number> // 60 秒ごとの、届いた時刻との差の下側 5%（秒。キーは 60 秒の番号）
  slope: number // 直線の傾き（秒 / 秒）
}
function ankleStance(blocks: [number, number, string][], node: number, align: Align): { st: Stance[]; clock: Clock } {
  const smp: { t: number; g: V3; a: V3 }[] = []
  const offs: { at: number; off: number }[] = []
  for (const [tp, nd, b64] of blocks) {
    if (nd !== node) continue
    const xs = decodeBlock(b64)
    if (!xs.length) continue
    offs.push({ at: tp, off: tp - xs[0].t / 1000 })
    for (const x of xs) smp.push({ t: x.t / 1000, g: x.g as V3, a: x.a as V3 })
  }
  if (smp.length < 500) return { st: [], clock: { bins: new Map(), slope: NaN } }
  smp.sort((p, q) => p.t - q.t)
  const bins = new Map<number, number[]>()
  for (const o of offs) {
    const k = Math.floor(o.at / 60)
    if (!bins.has(k)) bins.set(k, [])
    bins.get(k)!.push(o.off)
  }
  const keys = [...bins.keys()].sort((p, q) => p - q)
  const offK = new Map(keys.map((k) => [k, quant(bins.get(k)!, 0.05)]))
  const off0 = median(offs.map((o) => o.off))
  // 直線：60 秒ごとの値（真ん中の時刻 k·60 + 30）に当てはめる
  const xs = keys.map((k) => k * 60 + 30)
  const ys = keys.map((k) => offK.get(k)!)
  const mx = mean(xs)
  const my = mean(ys)
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  const slope = sxx > 0 ? xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx : 0
  const offOf = (ts: number) => {
    const at = ts + off0
    if (align === 'line') return my + slope * (at - mx)
    let best = keys[0]
    for (const k of keys) if (Math.abs(k * 60 + 30 - at) < Math.abs(best * 60 + 30 - at)) best = k
    return offK.get(best)!
  }
  const det = new StepDetector()
  det.running = true
  const out: Stance[] = []
  for (const x of smp) {
    det.sample(x.t, x.g, x.a)
    for (const st of det.steps()) out.push([st.ic + offOf(st.ic), st.to + offOf(st.to)])
  }
  return { st: out.sort((p, q) => p[0] - q[0]), clock: { bins: offK, slope } }
}

function ankles(L: { sensors?: { nodes?: { place: string; name?: string }[]; blocks?: [number, number, string][] } }, align: Align) {
  const s = L.sensors ?? {}
  const nodes = s.nodes ?? []
  const one = (place: string) => {
    const i = nodes.findIndex((n) => n.place === place && n.name)
    return i >= 0 && Array.isArray(s.blocks) ? ankleStance(s.blocks, i, align) : { st: [], clock: { bins: new Map(), slope: NaN } }
  }
  const l = one('左足首')
  const r = one('右足首')
  return { L: l.st, R: r.st, clock: { L: l.clock, R: r.clock } }
}

// トレッドミルの drill の記録（Mac の時計、ミリ秒）の区間を、スマホの時計にする。スマホの記録の wallMs（スマホの時計の日時）で合わせる。
// Mac とスマホの時計の差は確かめていない（どちらもネットで合わせた時計。1秒より小さい見込み＝推測）。区間は前後 3 秒ずつ削って使う
function drillSections(stamp: string, rows: (number | null)[][], cols: readonly string[]): Run['sections'] {
  const file = join(RUNS, `drill-${stamp}.json`)
  const it = cols.indexOf('t')
  const iw = cols.indexOf('wallMs')
  if (!existsSync(file) || iw < 0) return []
  const offs = rows.filter((r) => num(r[it]) !== undefined && num(r[iw]) !== undefined).map((r) => (r[it] as number) - (r[iw] as number) / 1000)
  const off = median(offs)
  const d = JSON.parse(readFileSync(file, 'utf8'))
  return (d.sections ?? [])
    .filter((s: { start?: number; end?: number }) => num(s.start) !== undefined && num(s.end) !== undefined)
    .map((s: { kind: string; name: string; start: number; end: number }) => ({ kind: s.kind, name: s.name, t0: s.start / 1000 + off + 3, t1: s.end / 1000 + off - 3 }))
    .filter((s: { t0: number; t1: number }) => s.t1 - s.t0 >= 8)
}

function loadRuns(): { runs: Run[]; skipped: string[] } {
  const runs: Run[] = []
  const skipped: string[] = []
  if (!existsSync(RUNS)) return { runs, skipped: [`${RUNS} がない`] }
  const files = readdirSync(RUNS).filter((x) => /^rfc-(phone|sensor)-.*\.json$/.test(x)).sort()
  const read = (file: string) => {
    const j = JSON.parse(readFileSync(join(RUNS, file), 'utf8'))
    return j.log ?? j
  }
  const stampOf = (file: string) => file.replace(/^rfc-(phone|sensor)-/, '').replace(/_.*$/, '')
  for (const file of files.filter((x) => x.startsWith('rfc-sensor-'))) {
    const L = read(file)
    const s = L.sensors ?? {}
    const hasAnkleNodes = ['左足首', '右足首'].every((p) => (s.nodes ?? []).some((n: { place: string; name?: string }) => n.place === p && n.name))
    if (!hasAnkleNodes) continue
    const stamp = stampOf(file)
    const phoneFile = files.find((x) => x.startsWith(`rfc-phone-${stamp}_`) && readFileSync(join(RUNS, x)).length > 1e6)
    if (!s.waistRaw && !phoneFile) {
      skipped.push(`rfc-sensor-${stamp}（腰のスマホの生の値がない）`)
      continue
    }
    const ankle = ankles(L, 'line')
    const ankleBin = ankles(L, 'bin')
    if (ankle.L.length < 100 || ankle.R.length < 100) {
      skipped.push(`rfc-sensor-${stamp}（足首の接地が少ない：左 ${ankle.L.length}・右 ${ankle.R.length}）`)
      continue
    }
    if (s.waistRaw && s.waistRawCols) {
      const { sensors, path } = currentSensorWaist(s, L.events)
      const gps = (L.events ?? []).some((e: [number, string]) => e[1] === 'gps: on')
      runs.push({ name: `rfc-sensor-${stamp}`, where: gps ? '外（センサーラン、GPS あり）' : 'センサーラン', path: path ?? '印あり', ms: rowsToMs(sensors.waistRaw!, sensors.waistRawCols!), ankle, ankleBin, clock: ankle.clock, sections: [] })
    } else if (phoneFile) {
      const P = currentPhoneLog(read(phoneFile))
      const sections = drillSections(stamp, P.rows, P.columns)
      runs.push({ name: `rfc-phone-${stamp}`, where: sections.length ? 'トレッドミル（drill の記録あり）' : '腰スマホ版', path: P.motionFrom ?? '印あり', ms: rowsToMs(P.rows, P.columns), ankle, ankleBin, clock: ankle.clock, sections })
    }
  }
  return { runs, skipped }
}

// ---- スマホの左右（アプリの side.ts に、アプリと同じ 4 秒の窓を重ねずに通す） ----
interface PStep {
  t: number
  side: Side
  ank: Side | null // 足首で見たその接地の足（その接地の真ん中が入る足首の接地。両方・どちらでもなければ null）
  stepMs: number | null
  effMs: number
}
function inside(xs: Stance[], t: number) {
  let lo = 0
  let hi = xs.length - 1
  let r = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (xs[mid][0] <= t) {
      r = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return r >= 0 && xs[r][1] >= t
}
function phoneSteps(run: Run) {
  const steps: PStep[] = []
  let running = 0
  let used = 0
  const ms = run.ms
  let a = 0
  while (a < ms.length) {
    // 途切れ（0.1 秒より長い間）と角速度の欠けで区切った塊の中を、4 秒ずつ
    let b = a + 1
    while (b < ms.length && ms[b].gx !== undefined && ms[b].t - ms[b - 1].t <= 0.1) b++
    const ch = ms.slice(a, b).filter((m) => m.gx !== undefined)
    a = b
    let i = 0
    for (let t0 = ch.length ? ch[0].t : 0; ch.length && t0 + PHONE.window <= ch[ch.length - 1].t; t0 += PHONE.window) {
      while (i < ch.length && ch[i].t < t0) i++
      let j = i
      while (j < ch.length && ch[j].t < t0 + PHONE.window) j++
      const w = ch.slice(i, j)
      if (w.length < PHONE.window * 30) continue
      const e = estimate(w)
      if (!e || !isRunning(e, 140)) continue
      running++
      const s = sideSteps(w)
      if (!s) continue
      used++
      for (const st of s.steps) {
        const l = inside(run.ankle.L, st.t)
        const r = inside(run.ankle.R, st.t)
        steps.push({ t: st.t, side: st.side, ank: l === r ? null : l ? 'L' : 'R', stepMs: st.stepMs, effMs: st.effMs })
      }
    }
  }
  return { steps, running, used }
}

// ---- 足首の値（1歩ずつ） ----
interface AStep {
  side: Side
  ic: number
  ct: number // 接地時間（ms）
  stepIc: number | null // 着地から、次の反対の足の着地まで（ms。時計は直線で合わせた）
  stepMid: number | null // 接地の真ん中から、次の反対の足の接地の真ん中まで（ms。直線）
  stepIcBin: number | null // 上と同じで、時計を 60 秒ごとに合わせたもの
  stepMidBin: number | null
}
// line と bin は、同じ見つけ方の同じ接地で、足した時計の差だけが違う（足ごとに並びが同じ）
function ankleSteps(an: { L: Stance[]; R: Stance[] }, bin: { L: Stance[]; R: Stance[] }): AStep[] {
  const tag = (side: Side) => an[side].map((s, i) => ({ side, s, b: bin[side][i] }))
  const all = [...tag('L'), ...tag('R')].sort((p, q) => p.s[0] - q.s[0])
  const step = (a: Stance, b: Stance) => ({ ic: (b[0] - a[0]) * 1000, mid: ((b[0] + b[1]) / 2 - (a[0] + a[1]) / 2) * 1000 })
  const out: AStep[] = []
  for (let i = 0; i < all.length; i++) {
    const { side, s, b } = all[i]
    const ct = (s[1] - s[0]) * 1000
    if (ct < 100 || ct > 500) continue
    const nx = all[i + 1]
    const ok = nx && nx.side !== side && nx.s[0] - s[0] >= 0.2 && nx.s[0] - s[0] <= 0.6
    const ln = ok ? step(s, nx.s) : null
    const bn = ok ? step(b, nx.b) : null
    out.push({ side, ic: s[0], ct, stepIc: ln?.ic ?? null, stepMid: ln?.mid ?? null, stepIcBin: bn?.ic ?? null, stepMidBin: bn?.mid ?? null })
  }
  return out
}

// ---- 窓ごとの左右差 ----
// 左右差の指数と、その偶然のぶれ（窓の中の歩の数とばらつきから：√(sL²/nL + sR²/nR) ÷ 平均 × 100）
function asymOf(l: number[], r: number[]) {
  if (l.length < SIDE.minPerSide || r.length < SIDE.minPerSide) return { a: NaN, se: NaN, l: NaN, r: NaN }
  const ml = mean(l)
  const mr = mean(r)
  const a = asymPct(ml, mr) ?? NaN
  const se = (Math.sqrt(sd(l) ** 2 / l.length + sd(r) ** 2 / r.length) / ((ml + mr) / 2)) * 100
  return { a, se, l: ml, r: mr }
}
const KEYS = ['pStep', 'pEff', 'pStepA', 'pEffA', 'aMid', 'aIc', 'aMidBin', 'aIcBin', 'aCt'] as const
type Key = (typeof KEYS)[number]
interface Win {
  run: string
  t0: number
  t1: number
  nP: [number, number]
  nA: [number, number]
  v: Record<Key, { a: number; se: number; l: number; r: number }>
}
function winOf(run: string, P: PStep[], A: AStep[], t0: number, t1: number): Win {
  const by = <T>(xs: T[], side: (x: T) => Side | null, val: (x: T) => number | null, s: Side) =>
    xs.filter((x) => side(x) === s).map(val).filter((x): x is number => x !== null && Number.isFinite(x))
  const pair = <T>(xs: T[], side: (x: T) => Side | null, val: (x: T) => number | null) => asymOf(by(xs, side, val, 'L'), by(xs, side, val, 'R'))
  return {
    run,
    t0,
    t1,
    nP: [P.filter((x) => x.side === 'L').length, P.filter((x) => x.side === 'R').length],
    nA: [A.filter((x) => x.side === 'L').length, A.filter((x) => x.side === 'R').length],
    v: {
      pStep: pair(P, (x) => x.side, (x) => x.stepMs),
      pEff: pair(P, (x) => x.side, (x) => x.effMs),
      pStepA: pair(P, (x) => x.ank, (x) => x.stepMs),
      pEffA: pair(P, (x) => x.ank, (x) => x.effMs),
      aMid: pair(A, (x) => x.side, (x) => x.stepMid),
      aIc: pair(A, (x) => x.side, (x) => x.stepIc),
      aMidBin: pair(A, (x) => x.side, (x) => x.stepMidBin),
      aIcBin: pair(A, (x) => x.side, (x) => x.stepIcBin),
      aCt: pair(A, (x) => x.side, (x) => x.ct),
    },
  }
}
// W 秒ごとに切る。スマホと足首の両方が、その窓のほとんどで歩を出していた窓だけ使う：
//   足首は左右とも 0.6 × W 歩以上（走っていれば 1 秒に左右 1.4 歩ほど）、スマホは左右とも足首の半分以上
function windows(run: string, P: PStep[], A: AStep[], W: number): Win[] {
  if (!P.length) return []
  const out: Win[] = []
  const start = Math.min(P[0].t, A[0]?.ic ?? Infinity)
  const end = Math.max(P[P.length - 1].t, A[A.length - 1]?.ic ?? -Infinity)
  for (let t0 = start; t0 + W <= end; t0 += W) {
    const w = winOf(run, P.filter((x) => x.t >= t0 && x.t < t0 + W), A.filter((x) => x.ic >= t0 && x.ic < t0 + W), t0, t0 + W)
    if (Math.min(...w.nA) < 0.6 * W || w.nP[0] < 0.5 * w.nA[0] || w.nP[1] < 0.5 * w.nA[1]) continue
    out.push(w)
  }
  return out
}

// スマホ と 足首 の比べ：かたより（スマホ − 足首の平均）、差のばらつき、相関、向きが合った割合（足首の左右差の大きさが th より大きい窓）
const TH = [2, 4, 6]
function agree(ws: Win[], p: Key, q: Key) {
  const xs = ws.filter((w) => Number.isFinite(w.v[p].a) && Number.isFinite(w.v[q].a))
  const P = xs.map((w) => w.v[p].a)
  const Q = xs.map((w) => w.v[q].a)
  const d = P.map((x, i) => x - Q[i])
  const signs = TH.map((th) => {
    const k = xs.map((_, i) => i).filter((i) => Math.abs(Q[i]) > th)
    return { n: k.length, same: k.filter((i) => Math.sign(P[i]) === Math.sign(Q[i])).length }
  })
  // 走りの中の動き：窓の値から、その走りの窓の平均を引いたもの（走りごとの一定のずれを除く）
  const runMean = (k: Key, run: string) => mean(xs.filter((w) => w.run === run).map((w) => w.v[k].a))
  const Pc = xs.map((w, i) => P[i] - runMean(p, w.run))
  const Qc = xs.map((w, i) => Q[i] - runMean(q, w.run))
  const dev = [2, 4].map((th) => {
    const k = xs.map((_, i) => i).filter((i) => Math.abs(Qc[i]) > th)
    return { n: k.length, same: k.filter((i) => Math.sign(Pc[i]) === Math.sign(Qc[i])).length }
  })
  return { n: xs.length, bias: mean(d), sdd: sd(d), r: corr(P, Q), rc: corr(Pc, Qc), signs, dev, seP: median(xs.map((w) => w.v[p].se)), seQ: median(xs.map((w) => w.v[q].se)) }
}

const COMPARE: { p: Key; q: Key; label: string }[] = [
  { p: 'pStep', q: 'aMid', label: '1歩の時間：スマホ（stepMs）と 足首の同じ決め方（接地の真ん中から次の真ん中）' },
  { p: 'pStep', q: 'aIc', label: '1歩の時間：スマホ（stepMs）と 足首のふつうの決め方（着地から次の着地）' },
  { p: 'pStep', q: 'aMidBin', label: '（比べ）1歩の時間：スマホ と 足首の同じ決め方。足首の時計を 60 秒ごとに合わせたもの（⑤ のやり方）' },
  { p: 'pEff', q: 'aCt', label: '接地：スマホの有効接地時間（effMs）と 足首の接地時間（着地〜離地）。決め方が違う' },
  { p: 'pStepA', q: 'aMid', label: '（参考）1歩の時間：スマホの値を足首の名前で分けたもの と 足首の同じ決め方' },
  { p: 'pEffA', q: 'aCt', label: '（参考）接地：スマホの値を足首の名前で分けたもの と 足首の接地時間' },
]

it('腰スマホの左右差の大きさを、両足首のセンサーと比べる', () => {
  const { runs, skipped } = loadRuns()
  if (!runs.length) {
    console.warn(`腰のスマホと両足首のそろった記録がない（${RUNS}）`)
    return
  }
  const lines: string[] = []
  const say = (s = '') => lines.push(s)
  say('# 腰スマホの左右差の大きさを、両足首のセンサーと比べる（実機の記録。sim/phone-side-real.sim.ts）')
  say()
  say('腰のスマホ1台で出す左右差の指数（(左 − 右) ÷ 左右の平均 × 100。正なら左が長い）を、同じ走りで両足首に付けたセンサー（sensor/contact.ts の StepDetector）の左右差と比べた。足首の値も推定で、本当の値（床反力）ではない。作り方は sim/phone-side-real.sim.ts の先頭。')
  say()
  say(`side.ts の数字はアプリのまま（late ${SIDE.late}・minAgree ${SIDE.minAgree}・minPerSide ${SIDE.minPerSide}・cutTol ${SIDE.cutTol}）。スマホの窓はアプリと同じ ${PHONE.window} 秒を重ねずに切り、走っている窓（ピッチ 140 以上）で side.ts が値を出した窓の歩を使った。長い窓（30・60 秒）は、足首の歩が左右とも 0.6 × 秒数 以上、スマホの歩が左右とも足首の半分以上の窓だけ使った。`)
  say()
  const sumAt = lines.length // まとめは、数を出したあとにここへ差し込む
  say('## 使った記録')
  say()
  say('| 記録 | 場所 | 前の決まりからの直し | 足首の接地（左 / 右） | スマホの走っている 4 秒の窓 | そのうち side.ts が値を出した | スマホの歩 | 足首の名前と同じ（両方・どちらでもないを除く） |')
  say('|---|---|---|---|---|---|---|---|')
  const data = runs.map((run) => {
    const ph = phoneSteps(run)
    const A = ankleSteps(run.ankle, run.ankleBin)
    const named = ph.steps.filter((s) => s.ank !== null)
    const same = named.filter((s) => s.ank === s.side).length
    say(`| ${run.name} | ${run.where} | ${run.path} | ${run.ankle.L.length} / ${run.ankle.R.length} | ${ph.running} | ${ph.used}（${f((ph.used / ph.running) * 100, 0)}%） | ${ph.steps.length} | ${f((same / named.length) * 100, 1)}%（${same}/${named.length}） |`)
    return { run, P: ph.steps, A }
  })
  if (skipped.length) say(`\n使えなかった記録：${skipped.join('、')}。`)
  say()
  say('足首の歩は、接地時間が 100〜500ms のものだけ。1歩の時間は、次の接地が反対の足で 0.2〜0.6 秒あとのときだけ。')
  say()
  say('### 足首の2つのセンサーの時計')
  say()
  say('足首の時刻は、センサーごとに「ブロックの届いた時刻（スマホの時計）− センサーの時刻」の下側 5% を 60 秒ごとに出して、スマホの時計に直す。届いた時刻は記録に 0.01 秒きざみで残るので、この値は 10ms ずつ跳ぶ。左右の値の差（左 − 右、最初の 60 秒からの変わり）が跳ぶと、1歩の時間の左右差が約 0.6% / ms 動く。下の表は、その左右の差の動きと、直線の傾き（スマホの時計に比べたセンサーの時計の進み方。ppm）。')
  say()
  say('| 記録 | 60 秒の数 | 左 − 右 の差の変わり：いちばん小さい〜大きい（ms） | その標準偏差（ms） | 0 でない 60 秒 | 傾き 左 / 右（ppm） | 直線の左 − 右 の変わり（始め → 終わり、ms） |')
  say('|---|---|---|---|---|---|---|')
  for (const run of runs) {
    const { L, R } = run.clock
    const ks = [...L.bins.keys()].filter((k) => R.bins.has(k)).sort((a, b) => a - b)
    if (!ks.length) continue
    const d0 = L.bins.get(ks[0])! - R.bins.get(ks[0])!
    const d = ks.map((k) => (L.bins.get(k)! - R.bins.get(k)! - d0) * 1000)
    const span = (ks[ks.length - 1] - ks[0]) * 60
    say(`| ${run.name} | ${ks.length} | ${f(Math.min(...d), 0)}〜${f(Math.max(...d), 0)} | ${f(sd(d), 1)} | ${d.filter((x) => Math.abs(x) > 0.5).length} | ${f(L.slope * 1e6, 1)} / ${f(R.slope * 1e6, 1)} | ${f((L.slope - R.slope) * span * 1000, 1)} |`)
  }
  say()
  say('このため、窓ごとの足首の1歩の時間は、直線で合わせたもの（line）を主に使い、60 秒ごと（⑤ のやり方、bin）も比べに出す。直線でも、2つのセンサーの時計の差は 1〜数 ms の一定のずれが残りうる（確かめられない）。')
  say()

  // ---- ① 走り全体 ----
  say('## ① 走り全体の左右差（走っている窓の歩を全部まとめる）')
  say()
  say('| 記録 | スマホ 1歩の時間 | 足首 1歩の時間（真ん中から真ん中） | 足首 1歩の時間（着地から着地） | （比べ）足首 1歩の時間（真ん中から真ん中、時計は 60 秒ごと） | スマホ 有効接地時間 | 足首 接地時間 | スマホの値を足首の名前で：1歩 / 接地 |')
  say('|---|---|---|---|---|---|---|---|')
  const whole: { name: string; w: Win }[] = []
  for (const { run, P, A } of data) {
    const t0 = Math.min(P[0]?.t ?? Infinity, A[0]?.ic ?? Infinity)
    const t1 = Math.max(P[P.length - 1]?.t ?? -Infinity, A[A.length - 1]?.ic ?? -Infinity)
    // 足首は、スマホが値を出した時間（4 秒の窓）の歩だけにそろえる
    const covered = (t: number) => P.some((p) => Math.abs(p.t - t) < 0.5)
    const w = winOf(run.name, P, A.filter((a) => covered(a.ic)), t0, t1 + 1)
    const v = (k: Key) => `${sg(w.v[k].a)}%（±${f(w.v[k].se)}）`
    say(`| ${run.name} | ${v('pStep')} | ${v('aMid')} | ${v('aIc')} | ${v('aMidBin')} | ${v('pEff')} | ${v('aCt')} | ${sg(w.v.pStepA.a)}% / ${sg(w.v.pEffA.a)}% |`)
    whole.push({ name: run.name, w })
  }
  say()
  say('左右ごとの平均（ms。左 / 右）：')
  say()
  say('| 記録 | スマホ 1歩の時間 | 足首 1歩の時間（真ん中から真ん中） | 足首 1歩の時間（着地から着地） | スマホ 有効接地時間 | 足首 接地時間 |')
  say('|---|---|---|---|---|---|')
  for (const { name, w } of whole) {
    const m = (k: Key) => `${f(w.v[k].l, 0)} / ${f(w.v[k].r, 0)}`
    say(`| ${name} | ${m('pStep')} | ${m('aMid')} | ${m('aIc')} | ${m('pEff')} | ${m('aCt')} |`)
  }
  say()
  say('かっこは、歩の数とばらつきから出した偶然のぶれ（1つの標準誤差）。走り全体では偶然のぶれは小さいので、スマホと足首の差はほぼ、決め方の違い・付け方・どちらかのずれ。')
  say()
  say('足首の1歩の時間は、左と右の2つのセンサーの時計を、それぞれスマホの時計に合わせてから出す。2つの合わせ方が 1ms ずれると、1歩の時間の左右差が約 0.6% 動く（左 → 右に +1ms、右 → 左に −1ms。1歩 約 345ms）。届いた時刻が 0.01 秒きざみなので、どちらの合わせ方でも、足首の1歩の時間の左右差には数 % の一定のずれが残りうる（大きさは確かめられない）。足首の接地時間は1つのセンサーの中の差なので、このずれはない。')
  say()

  // ---- ① 窓ごと ----
  const allWins: Record<number, Win[]> = {}
  for (const W of [30, 60]) {
    const ws = data.flatMap(({ run, P, A }) => windows(run.name, P, A, W))
    allWins[W] = ws
    say(`## ① ${W} 秒ごとの左右差：スマホ と 足首`)
    say()
    say('かたより＝スマホ − 足首 の平均。差のばらつき＝その標準偏差。相関＝窓どうし。向き＝足首の左右差の大きさが 2・4・6% より大きい窓で、スマホの左右差の符号（どちらが長いか）が同じだった割合。**スマホと足首の両方がいつも同じ向きにかたよっていると、向きはそれだけで 100% 近くになる**（下の「走りの中の動き」を合わせて見る）。走りの中の動き＝窓の値からその走りの窓の平均を引いた値どうしの相関と、足首の動きが 2・4% より大きい窓で向きが合った割合（走りごとの一定のずれを除いて、左右差の変わりを追えるか）。偶然のぶれ＝窓の中の歩の数とばらつきから出した左右差の標準誤差（窓の真ん中の値。スマホ / 足首）。')
    say()
    say('| 比べるもの | 記録 | 窓 | かたより | 差のばらつき | 相関 | 向き：2% 超 | 4% 超 | 6% 超 | 走りの中の動き：相関 | 動きの向き：2% 超 | 4% 超 | 偶然のぶれ（スマホ / 足首） |')
    say('|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const c of COMPARE) {
      const groups: [string, Win[]][] = [...data.map(({ run }) => [run.name, ws.filter((w) => w.run === run.name)] as [string, Win[]]), ['全部', ws]]
      for (const [g, xs] of groups) {
        const r = agree(xs, c.p, c.q)
        const s = r.signs.map((x) => (x.n ? `${f((x.same / x.n) * 100, 0)}%（${x.same}/${x.n}）` : '–（0）'))
        const dv = r.dev.map((x) => (x.n ? `${f((x.same / x.n) * 100, 0)}%（${x.same}/${x.n}）` : '–（0）'))
        say(`| ${c.label} | ${g} | ${r.n} | ${sg(r.bias)}% | ${f(r.sdd)}% | ${f(r.r)} | ${s[0]} | ${s[1]} | ${s[2]} | ${f(r.rc)} | ${dv[0]} | ${dv[1]} | ${f(r.seP)}% / ${f(r.seQ)}% |`)
      }
    }
    say()
  }

  // ---- ② 足首で見た左右差の大きさ ----
  say('## ② 足首で見た、この走りたちの左右差の大きさ')
  say()
  say('窓ごとの足首の左右差（符号つきの平均・窓どうしの標準偏差・大きさの真ん中・90%・いちばん大きい）と、窓の中の歩の数から出した偶然のぶれ（真ん中）。窓どうしの標準偏差が偶然のぶれと同じくらいなら、窓ごとの動きはほぼ偶然で、本当の左右差は走りの中でほとんど動いていない見込み。')
  say()
  say('| 値 | 窓 | 記録 | 窓の数 | 平均（符号つき） | 窓どうしの標準偏差 | 大きさの真ん中 | 大きさの 90% | いちばん大きい | 偶然のぶれ（真ん中） |')
  say('|---|---|---|---|---|---|---|---|---|---|')
  const NAT: { k: Key; label: string }[] = [
    { k: 'aCt', label: '足首 接地時間' },
    { k: 'aIc', label: '足首 1歩の時間（着地から着地）' },
    { k: 'aMid', label: '足首 1歩の時間（真ん中から真ん中）' },
    { k: 'aMidBin', label: '（比べ）足首 1歩の時間（真ん中から真ん中、時計は 60 秒ごと）' },
    { k: 'pEff', label: '（比べ）スマホ 有効接地時間' },
    { k: 'pStep', label: '（比べ）スマホ 1歩の時間' },
  ]
  for (const { k, label } of NAT) {
    for (const W of [30, 60]) {
      const groups: [string, Win[]][] = [...data.map(({ run }) => [run.name, allWins[W].filter((w) => w.run === run.name)] as [string, Win[]]), ['全部', allWins[W]]]
      for (const [g, xs] of groups) {
        const a = xs.map((w) => w.v[k].a).filter(Number.isFinite)
        const abs = a.map(Math.abs)
        say(`| ${label} | ${W} 秒 | ${g} | ${a.length} | ${sg(mean(a))}% | ${f(sd(a))}% | ${f(median(abs))}% | ${f(quant(abs, 0.9))}% | ${f(Math.max(...abs))}% | ${f(median(xs.map((w) => w.v[k].se)))}% |`)
      }
    }
  }
  say()

  // ---- ③ わざと崩した区間 ----
  say('## ③ わざと崩した区間（drill の記録）')
  say()
  const secRuns = data.filter((d) => d.run.sections.length)
  say('左右をわざと崩した区間（片脚をかばう・片側だけ強く蹴るなど）は、どの記録にもない。drill の記録があるのは、姿勢を崩した区間（猫背・胸を開く・頭を前に・腰を落とす・弾む、各 15 秒前後）のトレッドミルの走りだけ。区間は前後 3 秒ずつ削った（Mac とスマホの時計の差は確かめていない）。歩が少ないので、偶然のぶれが大きい。')
  say()
  if (secRuns.length) {
    say('| 記録 | 区間 | 秒 | スマホの歩（左 / 右） | スマホ 1歩 | 足首 1歩（真ん中） | スマホ 有効接地 | 足首 接地 |')
    say('|---|---|---|---|---|---|---|---|')
    for (const { run, P, A } of secRuns) {
      for (const s of run.sections) {
        if (!['drill', 'normal', 'gap'].includes(s.kind)) continue
        const w = winOf(run.name, P.filter((x) => x.t >= s.t0 && x.t < s.t1), A.filter((x) => x.ic >= s.t0 && x.ic < s.t1), s.t0, s.t1)
        const v = (k: Key) => (Number.isFinite(w.v[k].a) ? `${sg(w.v[k].a, 1)}%（±${f(w.v[k].se, 1)}）` : '–')
        say(`| ${run.name} | ${s.name} | ${f(s.t1 - s.t0, 0)} | ${w.nP[0]} / ${w.nP[1]} | ${v('pStep')} | ${v('aMid')} | ${v('pEff')} | ${v('aCt')} |`)
      }
    }
    say()
  }

  // ---- 限界 ----
  say('## 限界')
  say()
  say(`- 記録は ${runs.length} 本・1人（本人）だけ。窓の相関は、同じ走りの中で左右差がどれだけ動いたかに左右され、走りの間の違い（人・日・付け方の違い）は見ていない`)
  say('- 足首の値も、すねのジャイロから着地・離地を決めた推定で、本当の値（床反力）ではない。2本とも同じ2つのセンサー（左と右は毎回同じ個体）なので、センサーや付け方による足首の側の左右差は、2本で同じ向きに出て見分けられない（確かめていない）')
  say('- 足首の1歩の時間の左右差は、2つのセンサーの時計の合わせ方に強く左右される（上の「足首の2つのセンサーの時計」）。1歩の時間については、足首は正解として弱く、スマホと合わないときにどちらがずれているかは、この記録だけでは決められない')
  say('- スマホの有効接地時間（上下の加速度が 1g を上回る時間）と足首の接地時間（着地〜離地）は、決め方が違う。大きさがそろう保証はなく、かたよりはそのせいでもありうる')
  say('- 左右をわざと崩した走りがないので、本当の左右差が大きい（片脚をかばう）ときに測れるかは、ここでは分からない')
  say('- 腰のスマホは前・へその下のポーチ。真ん中からの横のずれは記録にない（仮想実験では横に 3cm ずらすと、1歩の時間で −0.3〜−1.2%、有効接地時間で −0.7〜−3.1% の左右差が作られた。sim/result-phone-side.md の ⑤。ただしそれは腰の後ろの付け方）')
  // ---- まとめ（数から書く） ----
  const S: string[] = ['## まとめ', '']
  const w60 = allWins[60]
  const st = agree(w60, 'pStep', 'aMid')
  const ct = agree(w60, 'pEff', 'aCt')
  const wr = (k: Key) => whole.map(({ name, w }) => `${name.replace(/^rfc-(phone|sensor)-/, '')} ${sg(w.v[k].a, 1)}%`).join('・')
  S.push(`- 使った走り：${runs.length} 本（${runs.map((r) => `${r.name}＝${r.where}`).join('、')}）。腰のスマホの左右の名前は、足首と ${data.map(({ P }) => { const n = P.filter((x) => x.ank !== null); return f((n.filter((x) => x.ank === x.side).length / n.length) * 100, 1) + '%' }).join('・')} 同じ`)
  S.push(`- 1歩の時間の左右差（走り全体）：スマホ ${wr('pStep')}、足首（真ん中から真ん中、時計は直線）${wr('aMid')}、（60 秒ごとの時計）${wr('aMidBin')}`)
  S.push(`- 1歩の時間の左右差（60 秒ごと、${st.n} 窓）：かたより ${sg(st.bias)}%・差のばらつき ${f(st.sdd)}%・相関 ${f(st.r)}・走りの中の動きの相関 ${f(st.rc)}。スマホの窓どうしの標準偏差は ${f(sd(w60.map((w) => w.v.pStep.a)))}%（偶然のぶれ ${f(st.seP)}%）、足首は ${f(sd(w60.map((w) => w.v.aMid.a)))}%（偶然のぶれ ${f(st.seQ)}%）`)
  S.push(`- 接地の左右差（走り全体）：スマホの有効接地時間 ${wr('pEff')}、足首の接地時間 ${wr('aCt')}`)
  S.push(`- 接地の左右差（60 秒ごと、${ct.n} 窓）：かたより ${sg(ct.bias)}%・差のばらつき ${f(ct.sdd)}%・相関 ${f(ct.r)}・走りの中の動きの相関 ${f(ct.rc)}。向きが合った（足首 2% 超）${ct.signs[0].same}/${ct.signs[0].n} 窓。ただしスマホが左が長い向きだった窓は ${w60.filter((w) => w.v.pEff.a > 0).length}/${w60.length}、足首は ${w60.filter((w) => w.v.aCt.a > 0).length}/${w60.length} で、どちらもほぼいつも同じ向きにかたよっているので、向きの数は当てにならない`)
  const ac = w60.map((w) => Math.abs(w.v.aCt.a)).filter(Number.isFinite)
  S.push(`- 足首の接地時間の左右差の大きさ（60 秒ごと）：真ん中 ${f(median(ac))}%・90% ${f(quant(ac, 0.9))}%・いちばん大きい ${f(Math.max(...ac))}%（偶然のぶれ 真ん中 ${f(median(w60.map((w) => w.v.aCt.se)))}%）。左が長い向きの窓 ${w60.filter((w) => w.v.aCt.a > 0).length}/${w60.length}（平均 ${sg(mean(w60.map((w) => w.v.aCt.a)))}%）`)
  S.push('- 左右をわざと崩した区間は、どの記録にもない（③）')
  S.push('')
  lines.splice(sumAt, 0, ...S)
  writeFileSync(OUT, lines.join('\n') + '\n')
  expect(runs.length).toBeGreaterThan(0)
})
