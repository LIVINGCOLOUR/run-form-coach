// 腰のスマホの信号を、本物（実機の記録）と仮想（Blender の体のお腹の前の皮膚の点、ばね・ダンパーの揺れあり・なし）で並べる
//   （sim/plan-blender-mount.md の直し④の材料。2026-12-09 本人「本物の揺れを仮想の信号に乗せないと、付け方のずれの実験は意味がない」）
//   本物：ふつうの区間だけ（Mac の drill の記録の崩しの区間を外す）、走り始めの基準（走った秒の 180 秒目まで）より後、生の値のある記録
//     （スマホ版の記録と、センサーランの腰の生の値 waistRaw）。src/modes/phone/axes.ts でいまの軸の決まりにそろえて読む
//   仮想：研究データ（RBDS）の 28人・秒速 2.5m（時速 9km。本人のトレッドミルの速さに近い）のふつうの走り、お腹の前の皮膚の点（sim/blender-mount-front.sim.ts と同じ点）。
//     揺れ：なし（かたく付けた）・ふつうのベルト（SNUG）・ゆるいポーチ（LOOSE）（sim/sway-band.ts の値。支点の置き方は phone-wobble.sim.ts と同じ）
//   並べるもの：体の向き（上下・前後・左右）の加速度と角速度の大きさの、周波数ごとの強さ（ウェルチ法、PHONE.fs に並べ直す）、
//     1歩ごとの形（1歩を 50 点にそろえた平均）からのずれの割合（歩ごとのばらつき）、細かい回転（mount.ts の gyroHf）
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/wobble-real.sim.ts（結果は sim/result-wobble-real.md）
import { expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { bodyJob, gridOut, runFromPoint } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { CUT, NOISE, BASE, BACK } from './form-phone'
import { loadForces, smoothRun } from './phone-data'
import { LOOSE, SNUG } from './sway-band'
import { trackOf, wobblePhone, type Mount } from './wobble'
import { BIN, BLENDER_DIR, listIds } from './mount-lib'
import { RUNNING } from '../src/core/params'
import { currentPhoneLog, currentSensorWaist } from '../src/modes/phone/axes'
import { mountFeatures } from '../src/modes/phone/mount'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, resample, stepCuts, type PhoneMeasure, type Vec3 } from '../src/modes/phone/signal'

const RBDS = process.env.RBDS_DIR
const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const OUT = process.env.SIM_OUT ?? 'sim/result-wobble-real.md'
const FS = PHONE.fs
const NSEG = 256 // ウェルチ法の1区切り（PHONE.fs で約5秒）
const BANDS: [number, number][] = [[0.5, 4], [4, 8], [8, 12], [12, 16], [16, 20], [20, FS / 2]]
const lines: string[] = []
const say = (s = '') => lines.push(s)
const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const med = (xs: number[]) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

// ---- 周波数の強さ（ウェルチ法：ハン窓、半分ずつ重ねる） ----
function fftPow(x: number[]): number[] {
  const n = x.length
  const re = x.slice()
  const im = new Array(n).fill(0)
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k)
        const s = Math.sin(a * k)
        const ur = re[i + k]
        const ui = im[i + k]
        const vr = re[i + k + len / 2] * c - im[i + k + len / 2] * s
        const vi = re[i + k + len / 2] * s + im[i + k + len / 2] * c
        re[i + k] = ur + vr
        im[i + k] = ui + vi
        re[i + k + len / 2] = ur - vr
        im[i + k + len / 2] = ui - vi
      }
  }
  return Array.from({ length: n / 2 + 1 }, (_, k) => re[k] * re[k] + im[k] * im[k])
}
// 区切りごとの強さを足していく（平均を引き、ハン窓）。acc[k]：周波数 k × FS / NSEG
function welchAdd(acc: { p: number[]; n: number }, x: number[]) {
  const w = Array.from({ length: NSEG }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (NSEG - 1)))
  for (let s = 0; s + NSEG <= x.length; s += NSEG / 2) {
    const seg = x.slice(s, s + NSEG)
    const m = seg.reduce((a, b) => a + b, 0) / NSEG
    const p = fftPow(seg.map((v, i) => (v - m) * w[i]))
    for (let k = 0; k < p.length; k++) acc.p[k] = (acc.p[k] ?? 0) + p[k]
    acc.n++
  }
}
const bandShare = (p: number[]) => {
  const tot = p.reduce((a, b, k) => a + (k * FS / NSEG >= 0.5 ? b : 0), 0)
  return BANDS.map(([a, b]) => p.reduce((s, v, k) => s + (k * FS / NSEG >= a && k * FS / NSEG < b ? v : 0), 0) / tot)
}

// ---- 1本の信号の特徴 ----
const AX = ['上下の加速度', '前後の加速度', '左右の加速度', '上下の軸まわりの回転', '前後の軸まわりの回転', '左右の軸まわりの回転'] as const
interface Feat {
  spec: { p: number[]; n: number }[] // 6つの向きの強さ
  rms: number[][] // 区切りごとの二乗平均（m/s²・rad/s）
  strideVar: number[][] // 1歩の平均の形からのずれの割合（ずれの分散 ÷ 全体の分散）
  hf: number[] // gyroHf（4秒ごと）
}
const newFeat = (): Feat => ({ spec: AX.map(() => ({ p: [], n: 0 })), rms: AX.map(() => []), strideVar: AX.map(() => []), hf: [] })
// 続いた生の値（ふつうの走り）を、体の向きに直して特徴を足す
function addSeg(f: Feat, ms: PhoneMeasure[]) {
  if (ms.length < 3 || ms[ms.length - 1].t - ms[0].t < NSEG / FS + 1) return
  const e = estimate(ms.slice(0, Math.min(ms.length, Math.round(8 * 60))))
  if (!e) return
  const { acc, gyro } = resample(ms)
  const up = e.up
  const fw = e.forward
  const lf = cross(up, fw)
  const g = acc.reduce((s, a) => s + dot(a, up), 0) / acc.length
  const chans: number[][] = [acc.map((a) => dot(a, up) - g), acc.map((a) => dot(a, fw)), acc.map((a) => dot(a, lf))]
  if (gyro) chans.push(gyro.map((w) => dot(w, up)), gyro.map((w) => dot(w, fw)), gyro.map((w) => dot(w, lf)))
  chans.forEach((x, i) => {
    welchAdd(f.spec[i], x)
    const m = x.reduce((a, b) => a + b, 0) / x.length
    f.rms[i].push(Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length))
  })
  // 1ストライド（2歩）の形：上下の加速度で1歩を切り（アプリの stepCuts）、2歩ずつ（左右がそろう）を 100 点にそろえた平均の形からのずれ
  const { cuts } = stepCuts(chans[0], FS / (e.cadence / 60))
  if (cuts.length > 8) {
    chans.forEach((x, i) => {
      const steps: number[][] = []
      for (let c = 0; c + 2 < cuts.length; c += 2) {
        const a = cuts[c]
        const b = cuts[c + 2]
        steps.push(Array.from({ length: 100 }, (_, j) => {
          const u = a + ((b - a) * j) / 100
          const k = Math.min(x.length - 2, Math.floor(u))
          return x[k] + (x[k + 1] - x[k]) * (u - k)
        }))
      }
      const avg = Array.from({ length: 100 }, (_, j) => steps.reduce((s, st) => s + st[j], 0) / steps.length)
      const all = steps.flat()
      const m = all.reduce((a, b) => a + b, 0) / all.length
      const tot = all.reduce((s, v) => s + (v - m) ** 2, 0)
      const res = steps.reduce((s, st) => s + st.reduce((q, v, j) => q + (v - avg[j]) ** 2, 0), 0)
      f.strideVar[i].push(res / tot)
    })
  }
  for (let s = 0; s + 4 <= ms[ms.length - 1].t - ms[0].t; s += 4) {
    const w = ms.filter((m) => m.t >= ms[0].t + s && m.t < ms[0].t + s + 4)
    const x = mountFeatures(w, e.cadence / 60)
    if (x?.gyroHf !== undefined) f.hf.push(x.gyroHf)
  }
}

// ---- 本物：ふつうの区間の、続いた生の値 ----
type Span = { a: number; b: number; kind: string }
const SPANS: Span[] = readdirSync(RUNS).filter((x) => /^drill-.*\.json$/.test(x)).flatMap((f) =>
  (JSON.parse(readFileSync(join(RUNS, f), 'utf8')).sections as { kind: string; start: number; end: number | null }[]).filter((s) => s.end !== null).map((s) => ({ a: s.start, b: s.end!, kind: s.kind })))
const isNormal = (ms: number) => SPANS.filter((s) => ms >= s.a && ms <= s.b).every((s) => s.kind === 'normal')
interface RealRun { label: string; where: string; device: string; ms: PhoneMeasure[]; toEpoch: (t: number) => number }
const REAL: { file: string; label: string; where: string; device: string }[] = [
  { file: 'rfc-phone-20261019-1525_phone-log-1792391117821.json', label: '10-19 Huawei', where: 'トレッドミル', device: 'Huawei（ウェブ）' },
  { file: 'rfc-phone-20261109-2046_phone-log-1794224760667.json', label: '11-09 iPhone', where: 'トレッドミル', device: 'iPhone（Bluefy）' },
  { file: 'rfc-phone-20261126-1024_phone-log-1795656273091.json', label: '11-26 iPhone', where: '外', device: 'iPhone（Bluefy）' },
  { file: 'rfc-sensor-20261114-1853_sensor-log-1794650017100.json', label: '11-14 iPhone（センサーラン）', where: '外', device: 'iPhone（Bluefy）' },
  { file: 'rfc-phone-20261203-1753_phone-log-1796287989655.json', label: '12-03 1753 iPhone', where: '外', device: 'iPhone（アプリ）' },
  { file: 'rfc-phone-20261203-1809_phone-log-1796288999485.json', label: '12-03 1809 iPhone（アプリが「ゆるい」）', where: '外', device: 'iPhone（アプリ）' },
]
function loadReal(x: (typeof REAL)[number]): RealRun | null {
  const p = join(RUNS, x.file)
  if (!existsSync(p)) return null
  const L = JSON.parse(readFileSync(p, 'utf8')).log
  let rows: (number | null)[][]
  let cols: readonly string[]
  if (x.file.startsWith('rfc-phone-')) {
    const log = currentPhoneLog(L)
    rows = log.rows
    cols = log.columns
  } else {
    const { sensors } = currentSensorWaist(L.sensors, L.events)
    rows = sensors.waistRaw!
    cols = sensors.waistRawCols!
  }
  const ix = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  const ms = rows.filter((r) => ix.slice(0, 4).every((i) => typeof r[i] === 'number')).map((r) => ({
    t: r[ix[0]] as number, ax: r[ix[1]] as number, ay: r[ix[2]] as number, az: r[ix[3]] as number,
    ...(typeof r[ix[4]] === 'number' ? { gx: r[ix[4]] as number, gy: r[ix[5]] as number, gz: r[ix[6]] as number } : {}),
  }))
  return { ...x, ms, toEpoch: (t: number) => L.clock.epochMs + (t * 1000 - L.clock.perfMs) }
}
// 走っていて（estimate）、走った秒が 180 秒より後で、ふつうの区間の秒が、続いて 12 秒以上あるところ
function realSegments(r: RealRun): { segs: PhoneMeasure[][]; sec: number; cadence: number[] } {
  const ms = r.ms
  const ok: number[] = []
  const cad: number[] = []
  let run = 0
  let a = 0
  for (let end = ms[0].t + PHONE.window; end <= ms[ms.length - 1].t; end += 1) {
    while (ms[a].t < end - PHONE.window) a++
    let b = a
    while (b < ms.length && ms[b].t <= end) b++
    const e = estimate(ms.slice(a, b))
    if (!isRunning(e, RUNNING.runSpm)) continue
    run++
    if (run > 180 && isNormal(r.toEpoch(end))) {
      ok.push(end)
      cad.push(e!.cadence)
    }
  }
  const segs: PhoneMeasure[][] = []
  let s0 = 0
  for (let i = 1; i <= ok.length; i++) {
    if (i < ok.length && ok[i] - ok[i - 1] <= 1.01) continue
    const t0 = ok[s0] - 1
    const t1 = ok[i - 1]
    if (t1 - t0 >= 12) segs.push(ms.filter((m) => m.t > t0 && m.t <= t1))
    s0 = i
  }
  return { segs, sec: ok.length, cadence: cad }
}

const CAD_MATCH = 163

it('腰のスマホの信号：本物と仮想', () => {
  if (!RBDS || !existsSync(BIN)) {
    console.log('RBDS_DIR か Blender がないので飛ばした')
    return
  }
  const rows: { label: string; where: string; device: string; sec: number; cad: number; f: Feat }[] = []
  for (const x of REAL) {
    const r = loadReal(x)
    if (!r) continue
    const { segs, sec, cadence } = realSegments(r)
    const f = newFeat()
    for (const s of segs) addSeg(f, s)
    rows.push({ label: x.label, where: x.where, device: x.device, sec, cad: med(cadence), f })
  }
  // 仮想
  const LV: { key: string; name: string; m: Mount | null }[] = [
    { key: 'rigid', name: '仮想：揺れなし（お腹の皮膚の点にかたく付けた）', m: null },
    { key: 'snug', name: '仮想：ふつうのベルト（SNUG）', m: SNUG },
    { key: 'loose', name: '仮想：ゆるいポーチ（LOOSE）', m: LOOSE },
  ]
  const vf = new Map(LV.map((l) => [l.key, newFeat()]))
  // ピッチを本物にそろえた組（本物のトレッドミルのピッチの真ん中 167〜170 歩/分に近い人：CAD_MATCH 歩/分以上）
  const vfm = new Map(LV.map((l) => [l.key, newFeat()]))
  const vcad: number[] = []
  let nMatch = 0
  const ids = listIds(RBDS)
  for (const id of ids) {
    const body = bodyJob(RBDS, id, '25')
    const normal = makeForm(body, loadForces(RBDS, id, '25'), FORMS[0], 2.5)
    const g = gridOut({ bin: BIN, dir: join(BLENDER_DIR, 'grid'), work: BLENDER_DIR, job: normal.job, tag: `${id}T25-normal-front`, side: 'front', asisRest: body.asisRest, asisRestRL: body.asisRestRL, blend: null })
    const sm = smoothRun(runFromPoint(g.skin(0, 0), g.pelvisW, normal.job.fps), CUT)
    const seed = Number(id.slice(4)) * 10 + 1
    const segs = LV.map((l) => {
      const o = { ...NOISE, seed }
      const ms = l.m
        ? wobblePhone(trackOf(sm, { ...BACK, off: [-l.m.lever[0], -l.m.lever[1], -l.m.lever[2]] }), { mount: l.m }, BASE, o).ms
        : wobblePhone(trackOf(sm, BACK), { mount: { ...SNUG, lever: [0, 0, 0] } }, BASE, { ...o, rigid: true }).ms
      // 両端の 1 秒は使わない（微分の端）
      return ms.filter((m) => m.t > 1 && m.t < ms[ms.length - 1].t - 1)
    })
    const e = estimate(segs[0].slice(0, 8 * 60))
    if (e) vcad.push(e.cadence)
    const match = !!e && e.cadence >= CAD_MATCH
    if (match) nMatch++
    LV.forEach((l, i) => {
      addSeg(vf.get(l.key)!, segs[i])
      if (match) addSeg(vfm.get(l.key)!, segs[i])
    })
  }
  const all = [
    ...rows.map((r) => ({ name: `本物：${r.label}（${r.where}）`, f: r.f })),
    ...LV.map((l) => ({ name: l.name, f: vf.get(l.key)! })),
    ...LV.map((l) => ({ name: `${l.name}・ピッチ ${CAD_MATCH} 以上の ${nMatch} 人`, f: vfm.get(l.key)! })),
  ]
  expect(all.length).toBeGreaterThan(0)

  say('# 腰のスマホの信号：本物（実機の記録）と仮想（Blender の体のお腹の前）（sim/wobble-real.sim.ts）')
  say()
  say('sim/plan-blender-mount.md の直し④の材料。本物はふつうの区間だけ（Mac の drill の記録の崩しの区間を外す）、走った秒の 180 秒目より後、12 秒以上続いたところ。' +
    `仮想は研究データ（RBDS）の ${ids.length} 人・秒速 2.5m（約28秒の1本ずつ。両端 1 秒を除く）、お腹の前の皮膚の点（sim/blender-mount-front.sim.ts と同じ）。スマホの雑音は ④ と同じ（form-phone.ts の NOISE）。` +
    `どれも PHONE.fs（${FS} 回/秒）に並べ直し、体の向き（上：区切りの初め 8 秒の estimate の up、前：forward）に直してから比べた。`)
  say()
  say('## 使った本物の記録')
  say()
  say('| 記録 | 端末 | トレッドミル・外 | 使えたふつうの走りの秒 | ピッチの真ん中（歩/分） | 区切り（約5秒）の数 |')
  say('|---|---|---|---|---|---|')
  for (const r of rows) say(`| ${r.label} | ${r.device} | ${r.where} | ${r.sec} | ${fx(r.cad, 0)} | ${r.f.spec[0].n} |`)
  say(`| 仮想（秒速 2.5m） | - | トレッドミル | 約 26 × ${ids.length} 人 | ${fx(med(vcad), 0)} | ${vf.get('rigid')!.spec[0].n} |`)
  say(`| 仮想（秒速 2.5m・ピッチ ${CAD_MATCH} 以上） | - | トレッドミル | 約 26 × ${nMatch} 人 | ${fx(med(vcad.filter((c) => c >= CAD_MATCH)), 0)} | ${vfm.get('rigid')!.spec[0].n} |`)
  say()
  say('## 1. 揺れの大きさと、周波数ごとの割合')
  say()
  say(`各欄：二乗平均（区切りの真ん中。加速度 m/s²・回転 rad/s）と、0.5Hz より上の強さのうち、各帯（${BANDS.map(([a, b]) => `${a}〜${b}Hz`).join('・')}）の割合（%）。1歩は約 2.8Hz（ピッチ 165 歩/分）、その倍音が 5.5・8.3・11Hz…。` +
    '仮想の体の動きは、骨盤の印を 15Hz より上を落としてから作る（CUT）ので、15Hz より上は、ばね・ダンパーの揺れとスマホの雑音だけ。')
  say()
  for (let i = 0; i < AX.length; i++) {
    say(`### ${AX[i]}`)
    say()
    say(`| もの | 二乗平均 | ${BANDS.map(([a, b]) => `${a}〜${b}Hz`).join(' | ')} |`)
    say(`|---|---|${BANDS.map(() => '---').join('|')}|`)
    for (const a of all) {
      if (!a.f.spec[i].n) continue
      say(`| ${a.name} | ${fx(med(a.f.rms[i]), 3)} | ${bandShare(a.f.spec[i].p).map((x) => fx(x * 100, 1)).join(' | ')} |`)
    }
    say()
  }
  say('## 2. 1ストライドごとのばらつき（2歩の平均の形からのずれの割合）')
  say()
  say('上下の加速度で1歩を切り（アプリの stepCuts）、2歩ずつ（左右の1組）を 100 点にそろえて平均した形からの、ずれの分散 ÷ 全体の分散（区切りの真ん中）。0 なら毎歩まったく同じ形。仮想は 30 秒弱の同じ人の歩で、ゆっくりした変わりが入りにくい。')
  say()
  say(`| もの | ${AX.join(' | ')} |`)
  say(`|---|${AX.map(() => '---').join('|')}|`)
  for (const a of all) say(`| ${a.name} | ${AX.map((_, i) => fx(med(a.f.strideVar[i]), 2)).join(' | ')} |`)
  say()
  say('## 3. 細かい回転（gyroHf、mount.ts。4秒ごと、rad/s）')
  say()
  say('| もの | 10% | 50% | 90% | 最大 | 窓の数 |')
  say('|---|---|---|---|---|---|')
  const qq = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
  for (const a of all) if (a.f.hf.length) say(`| ${a.name} | ${fx(qq(a.f.hf, 0.1))} | ${fx(qq(a.f.hf, 0.5))} | ${fx(qq(a.f.hf, 0.9))} | ${fx(Math.max(...a.f.hf))} | ${a.f.hf.length} |`)
  say()
  say('## 限界')
  say()
  say('- 本物は本人1人。トレッドミルの記録は 2本（10-19 Huawei・11-09 iPhone）、外は 2本。速さは本物の記録では測っていない（トレッドミルは時速 約9km）')
  say('- 本物の揺れには、ポーチの揺れ・お腹のやわらかさ・歩ごとの自然なばらつき・スマホの雑音が全部入っていて、ここでは分けられない')
  say('- 仮想は 30 秒弱の同じ歩なので、歩ごとのばらつきは本物より小さく出やすい（ゆっくりした変わりが入らない）')
  writeFileSync(OUT, lines.join('\n') + '\n')
}, 3 * 3600_000)
