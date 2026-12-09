// 仮想実験（腰スマホのアプリの値で、ゆれの中で拾える、いちばん小さい変化はどれだけか。④）
//   1. 主な結果（作った崩れによらない）：研究データ（RBDS）のふつうの走りどうしの変わりの幅。
//      同じ人・同じ速さで、前半の1秒の値の真ん中を基準（アプリが本人の走り出しを基準にするのと同じ形）にし、
//      後半の1秒の値（窓1つ：アプリの1秒の値は直近 PHONE.window 秒、接地の割合・山は WAIST_SIT.window 秒）と、
//      後半の続けて7秒の値の真ん中の、基準からの変わりを集める。「x% の幅」＝変わりの分布の x% と (100 − x)% の点（窓ごとの割合）。
//      これは「これより小さい変化は、ゆれに埋もれて拾えない」下の端で、「これより大きければ拾える」ではない（本人の幅はもっと広い）
//      雑音の段（基準と比べる走りで、雑音の乱数の種は別）：
//        L0 スマホの雑音だけ／L1 付け直し 2〜3cm（phone.sim.ts の ④ と同じ5通り）／L2 ふつうのベルト（基準と比べる走りで同じベルト。sim/wobble.ts）
//        L2a・L2b ベルトの締め具合が変わる（比べる走りだけ、ばねの固有の周波数を 0.8 倍・1.25 倍）／L3 ゆるいポーチ（参考。作り物の見込みが強い）
//      ベルト・ポーチの支点は phone-wobble.sim.ts と同じ置き方（スマホの点はどの段でも BACK、支点はその lever 上）
//      腰スマホの点：研究データの左右の PSIS の印の真ん中（本物の皮膚の動き。主）と、骨盤の印の集まりに固く付けた点。Blender の体は通さない
//      端の確からしさ：人を引き直した幅（ブートストラップ、人を単位に）を添える
//      速さが変わっただけ：RBDS の3つの速さのあいだ（と、そのあいだを直線でなぞった ±5%・±10%）、Van Hooren 2024 の同じ人の本物の速さの変化（約 +8%・−10%）
//   2. 作った崩れ（③ の sim/blender-form.ts。「着地を前に」は入れない）は、③ と同じ5つの扱いの変わりの幅が、1 の幅より
//      「5つとも大きい／5つとも小さい／またぐ」かだけを書く。当たった割合は出さない
//   3. 本人の記録（2026-11-09 の腰の iPhone、トレッドミル。2026-11-14 の外のセンサーランの腰の iPhone は参考）：1 と同じ決め方の幅、崩しの区間の変わり、
//      仮想の幅を線にしたときの外れた声の回数
//   4. params.ts の線について、言えること・言えないこと
// 動かし方：RBDS_DIR=… npx vitest run --config sim/vitest.config.ts sim/blender-phone-form.sim.ts（結果は sim/result-blender-phone-form.md）
//   BLENDER_DIR：③ の書き出し（皮膚の点の場所を読むだけ）。PHONE_FORM_RUNS：走りの組（既定 all）。VH_DIR：Van Hooren の5つの速さ（なければその節を飛ばす）
//   RFC_RUNS_DIR：本人の記録（既定 ~/Developer/research-data/runs）。メモリが足りなければ NODE_OPTIONS=--max-old-space-size=12288 を付ける
import { expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { blenderOut, bodyJob, runFromPoint } from './blender-data'
import { FORMS, makeForm } from './blender-form'
import { APP_KEYS, BACK, BASE, CUT, NOISE, VARIANTS, appSecs, appsOf, med, q, skinOffOf, type App, type AppSec } from './form-phone'
import { loadForces, smoothRun, virtualPhone, type SmoothRun } from './phone-data'
import { loadVh } from './vh-run'
import { trackOf, wobblePhone, type Mount } from './wobble'
import { BASE_SKIP, LAB_SETTLE, type LabSection } from '../src/modes/phone/labValues'
import type { PhoneLog } from '../src/modes/phone/log'
import { currentPhoneLog, currentSensorWaist } from '../src/modes/phone/axes'
import { PHONE, PHONE_LIMITS } from '../src/modes/phone/params'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { findJump } from '../scripts/treadmill/replay'

const RBDS = process.env.RBDS_DIR
const BIN = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const DIR = process.env.BLENDER_DIR ?? join(homedir(), 'Developer/research-data/blender')
const OUT = process.env.SIM_OUT ?? 'sim/result-blender-phone-form.md'
const RUNS = process.env.PHONE_FORM_RUNS ?? 'all'
const RUNS_DIR = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const VH = process.env.VH_DIR ?? join(homedir(), 'Developer/research-data/vanhooren')
const SPEEDS = ['25', '35', '45']
const MED_N = 7 // 続けて何秒の真ん中を「区間の値」とするか（本人の記録の崩しの区間で値が出た秒 7〜8）
const BASE_N = 9 // 本人の記録に sim と同じ決め方を当てるときの基準の秒（sim の前半の1秒の値の数とそろえる）
const BOOT = 300 // 人を引き直す回数

// 値：アプリの値（form-phone.ts の APP_KEYS）と、腰スマホのモードの接地の割合（4秒の窓）
const KEYS: { k: string; name: string }[] = [...APP_KEYS.map((x) => ({ k: x.k as string, name: x.name })), { k: 'duty4', name: '接地の割合（腰スマホのモード、4秒の窓）' }]
const valOf = (s: AppSec, k: string): number | undefined => (k === 'duty4' ? s.duty4 : s.v[k as keyof App])

// 付け直しのずれ（phone.sim.ts の ④ と同じ。体の座標：x 前・y 左・z 上、m）
const SHIFTS: V3[] = [[0, -0.03, 0], [0, 0.03, 0], [0, 0, 0.03], [0, 0, -0.03], [-0.02, 0, 0]]
// ベルト・ポーチ（phone-wobble.sim.ts の LADDER の snug・loose と同じ値。そちらは外に出していないので、ここに同じ値を書く）
const MM = 0.001
const DEG = Math.PI / 180
const mk = (fT: V3, zT: number, gapMm: V3, fR: V3, zR: number, gapDeg: number, leverCm: number): Mount => ({
  fT, zT: [zT, zT, zT], gapT: [gapMm[0] * MM, gapMm[1] * MM, gapMm[2] * MM], fR, zR: [zR, zR, zR], gapR: [gapDeg * DEG, gapDeg * DEG, gapDeg * DEG], lever: [0, 0, -leverCm / 100], rg: 0.045,
})
const SNUG = mk([17, 17, 15], 0.25, [0, 0, 0], [12, 12, 12], 0.25, 0, 2)
const LOOSE = mk([8, 8, 7], 0.15, [1.5, 1, 3], [6, 6, 6], 0.15, 2, 4)
const scaleF = (m: Mount, f: number): Mount => ({ ...m, fT: m.fT.map((x) => x * f) as V3, fR: m.fR.map((x) => x * f) as V3 })

type LevelKey = 'L0' | 'L1' | 'L2' | 'L2a' | 'L2b' | 'L3'
const LEVELS: { key: LevelKey; name: string }[] = [
  { key: 'L0', name: 'L0 スマホの雑音だけ' },
  { key: 'L1', name: 'L1 付け直し 2〜3cm' },
  { key: 'L2', name: 'L2 ふつうのベルト（ベルトが変わらない）' },
  { key: 'L2a', name: 'L2a ベルトが緩む（ばね 0.8 倍）' },
  { key: 'L2b', name: 'L2b ベルトがきつくなる（ばね 1.25 倍）' },
  { key: 'L3', name: 'L3 ゆるいポーチ（参考）' },
]
type PointKey = 'mk' | 'rg'
const POINTS: { key: PointKey; name: string }[] = [
  { key: 'mk', name: '印の点（左右の PSIS の印の真ん中。本物の皮膚の動き）' },
  { key: 'rg', name: '骨盤に固く付けた点（印の集まりで運んだ剛体の点）' },
]

const fx = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const pct = (x: number | undefined) => (x !== undefined && Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%` : '-')
const lines: string[] = []
const say = (s = '') => lines.push(s)

// ---- 変わりを集める（人ごと） ----
type Ch = Record<string, number[]>
const emptyCh = (): Ch => Object.fromEntries(KEYS.map((k) => [k.k, [] as number[]]))
interface Sub {
  one: Ch // 1秒の値（窓1つ）の、基準からの変わり
  m7: Ch // 続けて MED_N 秒の真ん中の変わり
}
const emptySub = (): Sub => ({ one: emptyCh(), m7: emptyCh() })
type Pool = Map<string, Sub> // 人 → 変わり
const POOLS = new Map<string, Pool>() // かぎ：点/段/速さ
const subOf = (key: string, subj: string) => {
  let p = POOLS.get(key)
  if (!p) POOLS.set(key, (p = new Map()))
  let s = p.get(subj)
  if (!s) p.set(subj, (s = emptySub()))
  return s
}
type Vals = Record<string, number>
const medOf = (ss: AppSec[]): Vals => {
  const o: Vals = {}
  for (const k of KEYS) {
    const xs = ss.map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
    if (xs.length) o[k.k] = med(xs)
  }
  return o
}
// 基準：前半（窓の終わり ≤ mid）の1秒の値の真ん中。比べる値：後半（窓の始まり ≥ mid）の1秒の値
const baseOf = (ss: AppSec[], mid: number) => medOf(ss.filter((s) => s.end <= mid))
const testOf = (ss: AppSec[], mid: number) => ss.filter((s) => s.end - WAIST_SIT.window >= mid)
// scale を渡したときは、scale にある値だけ（相手の速さで値がない人を「変わらない」と数えない）
function addChanges(sub: Sub, base: Vals, test: AppSec[], scale?: Vals) {
  for (const k of KEYS) {
    const b = base[k.k]
    if (!b) continue
    if (scale && scale[k.k] === undefined) continue
    const f = scale ? scale[k.k] : 1
    const xs = test.map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x)).map((x) => x * f)
    for (const x of xs) sub.one[k.k].push(x / b - 1)
    for (let i = 0; i + MED_N <= xs.length; i++) sub.m7[k.k].push(med(xs.slice(i, i + MED_N)) / b - 1)
  }
}
const flat = (p: Pool | undefined, kind: 'one' | 'm7', k: string) => (p ? [...p.values()].flatMap((s) => s[kind][k]) : [])
const merge = (...ps: (Pool | undefined)[]): Pool => {
  const o: Pool = new Map()
  ps.forEach((p, i) => p?.forEach((s, subj) => o.set(`${i}/${subj}`, s)))
  return o
}
// 帯：窓ごとに、ふつうの走りの変わりが下・上に出る割合が x 以下になる大きさ
const band = (xs: number[], x: number): [number, number] => [q(xs, x), q(xs, 1 - x)]
// 人を引き直した帯の端の 2.5〜97.5%（人の数が少ないと広い）
let seedR = 12345
const rnd = () => {
  seedR = (seedR * 1664525 + 1013904223) >>> 0
  return seedR / 4294967296
}
function bootBand(p: Pool | undefined, kind: 'one' | 'm7', k: string, x: number) {
  if (!p) return null
  const subs = [...p.values()]
  const lo: number[] = []
  const hi: number[] = []
  for (let b = 0; b < BOOT; b++) {
    const xs: number[] = []
    for (let i = 0; i < subs.length; i++) xs.push(...subs[Math.floor(rnd() * subs.length)][kind][k])
    const [a, c] = band(xs, x)
    lo.push(a)
    hi.push(c)
  }
  return { lo: [q(lo, 0.025), q(lo, 0.975)] as [number, number], hi: [q(hi, 0.025), q(hi, 0.975)] as [number, number] }
}
const bandCell = (xs: number[], x: number) => {
  const [lo, hi] = band(xs, x)
  return `${pct(lo)}〜${pct(hi)}`
}

// 支点は、スマホの点の lever 上。スマホの点はどの段でも BACK（phone-wobble.sim.ts と同じ置き方）
function phoneOf(sm: SmoothRun, how: { off?: V3; mount?: Mount }, seed: number, from?: number, to?: number): PhoneMeasure[] {
  const o = { ...NOISE, seed, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }
  if (how.mount) {
    const l = how.mount.lever
    return wobblePhone(trackOf(sm, { ...BACK, off: [-l[0], -l[1], -l[2]] }), { mount: how.mount }, BASE, o).ms
  }
  return virtualPhone(sm, how.off ? { ...BACK, off: how.off } : BACK, BASE, o).ms
}

function listRuns(): [string, string][] {
  if (RUNS !== 'all') return RUNS.split(',').map((s) => s.trim().split('/') as [string, string])
  const have = (id: string, sp: string) => existsSync(join(RBDS!, `${id}runT${sp}markers.txt`)) && existsSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const all = [...new Set(readdirSync(RBDS!).filter((f) => /^RBDS\d{3}runT\d\dforces\.txt$/.test(f)).map((f) => f.slice(0, 7)))].sort()
  const ff = (id: string, sp: string) => readFileSync(join(RBDS!, `${id}runT${sp}forces.txt`))
  const ids = all.filter((id) => SPEEDS.every((sp) => have(id, sp)) && !(ff(id, '25').equals(ff(id, '35')) || ff(id, '35').equals(ff(id, '45')) || ff(id, '25').equals(ff(id, '45'))))
  return ids.flatMap((id) => SPEEDS.map((sp) => [id, sp] as [string, string]))
}

// ---- 本人の記録 ----
const rawOf = (rows: (number | null)[][], cols: readonly string[]): PhoneMeasure[] => {
  const [it, ix, iy, iz, igx, igy, igz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  return rows.map((r) => ({ t: r[it] as number, ax: r[ix] as number, ay: r[iy] as number, az: r[iz] as number, gx: (r[igx] as number) ?? undefined, gy: (r[igy] as number) ?? undefined, gz: (r[igz] as number) ?? undefined }))
}
// sim と同じ決め方：続いた1秒の値の列で、BASE_N 秒の真ん中を基準にし、窓が重ならないところから（基準の最後の窓の終わり ＋ WAIST_SIT.window 秒）の
// 1秒の値と、続けて MED_N 秒の真ん中の変わりを集める（1秒ずつずらす）
function slideChanges(sub: Sub, seg: AppSec[]) {
  for (let i = 0; i + BASE_N <= seg.length; i++) {
    const base = medOf(seg.slice(i, i + BASE_N))
    const lastEnd = seg[i + BASE_N - 1].end
    const j = seg.findIndex((s) => s.end >= lastEnd + WAIST_SIT.window)
    if (j < 0 || j + MED_N > seg.length) break
    for (const k of KEYS) {
      const b = base[k.k]
      if (!b) continue
      const xs = seg.slice(j, j + MED_N).map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
      if (xs.length) sub.one[k.k].push(xs[0] / b - 1)
      if (xs.length === MED_N) sub.m7[k.k].push(med(xs) / b - 1)
    }
  }
}
// 1秒ずつ続いている（走っている）秒のかたまりに分ける
const segmentsOf = (ss: AppSec[]) => {
  const out: AppSec[][] = []
  let cur: AppSec[] = []
  for (const s of ss) {
    const ok = s.v.cad !== undefined
    if (ok && cur.length && s.end - cur[cur.length - 1].end > 1.5) {
      out.push(cur)
      cur = []
    }
    if (ok) cur.push(s)
    else if (cur.length) {
      out.push(cur)
      cur = []
    }
  }
  if (cur.length) out.push(cur)
  return out
}
interface Real {
  offset: number
  jump: { d: number; strength: number } | null
  base: Vals
  baseN: number
  rows: { label: string; kind: string; n: number; ch: Vals }[]
  simAll: Sub // sim と同じ決め方（ふつう・戻し・残りの全部）
  simRest: Sub // 同じ（残りだけ）
  gAll: Sub // 基準（最初のふつう）に対する、ふつう・戻し・残りの変わり
  gRest: Sub
  restSecs: AppSec[]
  restMin: number
  sinkGap: number[] // 戻しの区間の沈み込みの変わり
}
function real1109(): Real | string {
  const drillPath = join(RUNS_DIR, 'drill-20261109-2046.json')
  const phonePath = join(RUNS_DIR, 'rfc-phone-20261109-2046_phone-log-1794224760667.json')
  if (!existsSync(drillPath) || !existsSync(phonePath)) return `記録のファイルがない（${RUNS_DIR}）`
  const drill = JSON.parse(readFileSync(drillPath, 'utf8')) as { sections: (Omit<LabSection, 'end'> & { end: number | null; after?: string })[]; jumpAt?: number }
  const phone = JSON.parse(readFileSync(phonePath, 'utf8')) as { log?: PhoneLog } & PhoneLog
  // 生の値は、いまの決まり（src/modes/phone/axes.ts：端末の x・y・z 軸まわりの角速度、加速度は W3C の向き）にそろえて読む。
  // この記録（2026-11-09、iOS の Bluefy）は印のない前の記録なので、角速度の並びと加速度の符号を直す（ブレーキはジャイロで向きを直すので、並びで値が変わる）
  const log: PhoneLog = currentPhoneLog(phone.log ?? phone)
  const raw = rawOf(log.rows as (number | null)[][], log.columns)
  // 1秒の値は、生の値を今のコードで出し直す（仮想の走りと同じ道。③ はアプリが記録した1秒の値を使ったので、少し違う）
  const ss = appSecs(raw, raw[0].t, raw[raw.length - 1].t)
  const toT = (wallMs: number) => (wallMs - log.clock.epochMs + log.clock.perfMs) / 1000
  const j = drill.jumpAt ? findJump(phone, drill.jumpAt) : null
  const jump = j ? { d: (j.T - drill.jumpAt!) / 1000, strength: j.strength } : null
  const offset = jump && jump.strength >= 10 ? jump.d - 0.55 : 0
  const lastEnd = ss[ss.length - 1].end
  const secs = drill.sections.map((x) => ({ ...x, s: toT(x.start + offset * 1000), e: x.end === null ? lastEnd : toT(x.end + offset * 1000) }))
  const inside = (x: { s: number; e: number }, skip: number) => ss.filter((s) => s.end >= x.s + skip && s.end < x.e)
  const n1 = secs.find((x) => x.key === 'normal1')
  if (!n1) return '最初のふつうがない'
  const baseSecs = inside(n1, Math.min(BASE_SKIP, (n1.e - n1.s) / 2))
  const base = medOf(baseSecs)
  const names: Record<string, string> = {}
  for (const x of secs) names[x.key] = x.name
  let prevDrill = ''
  const rows: Real['rows'] = []
  for (const x of secs) {
    if (x.kind === 'drill') prevDrill = x.name
    if (x.kind !== 'drill' && x.kind !== 'gap') continue
    const v = medOf(inside(x, LAB_SETTLE))
    const ch: Vals = {}
    for (const k of KEYS) if (v[k.k] !== undefined && base[k.k]) ch[k.k] = v[k.k] / base[k.k] - 1
    rows.push({ label: x.kind === 'gap' ? `${x.name}（${prevDrill}のあと）` : x.name, kind: x.kind, n: inside(x, LAB_SETTLE).filter((s) => s.v.cad !== undefined).length, ch })
  }
  const rest = secs.filter((x) => x.kind === 'normal' && x.key !== 'normal1')
  const gaps = secs.filter((x) => x.kind === 'gap')
  const restSecs = rest.flatMap((x) => inside(x, LAB_SETTLE))
  const simAll = emptySub()
  const simRest = emptySub()
  for (const seg of segmentsOf(baseSecs)) slideChanges(simAll, seg)
  for (const x of [...gaps, ...rest]) for (const seg of segmentsOf(inside(x, LAB_SETTLE))) slideChanges(simAll, seg)
  for (const x of rest) for (const seg of segmentsOf(inside(x, LAB_SETTLE))) slideChanges(simRest, seg)
  const gAll = emptySub()
  const gRest = emptySub()
  for (const x of [...gaps, ...rest]) addChanges(gAll, base, inside(x, LAB_SETTLE))
  for (const x of rest) addChanges(gRest, base, inside(x, LAB_SETTLE))
  return {
    offset, jump, base, baseN: baseSecs.length, rows, simAll, simRest, gAll, gRest, restSecs,
    restMin: rest.reduce((a, x) => a + (x.e - x.s), 0) / 60,
    sinkGap: rows.filter((r) => r.kind === 'gap').map((r) => r.ch.sink).filter((x) => x !== undefined),
  }
}
// 2026-11-14 の外のセンサーランの腰の iPhone（生の値 waistRaw）。走っている間（sensor:run on の 60 秒あとから、最後の sensor:run off まで）
function real1114(): { sub: Sub; min: number; note: string } | string {
  const files = existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR).filter((f) => f.startsWith('rfc-sensor-20261114')) : []
  for (const f of files) {
    const d = JSON.parse(readFileSync(join(RUNS_DIR, f), 'utf8')) as { log?: unknown }
    const log = (d.log ?? d) as { sensors: { waistRaw?: (number | null)[][]; waistRawCols?: string[]; motion?: { axes: number; accSign: 1 | -1 } }; events: [number, string][] }
    // センサーの値がない記録もある（2026-11-14 18:52 の記録は sensors の欄がない。わけは確かめていない）。腰の生の値がないものとして飛ばす
    if (!log.sensors) continue
    // 腰の生の値は、いまの決まり（src/modes/phone/axes.ts）にそろえて読む。印のない前のセンサーランの記録は iOS のウェブ（Bluefy）とみて直す（axes.ts の legacySensorPath。推測）
    const sensors = currentSensorWaist(log.sensors, log.events).sensors
    const w = sensors.waistRaw
    if (!w || !sensors.waistRawCols || w.length < 1000) continue
    const on = log.events.find(([, t]) => t.startsWith('sensor:run on'))
    const off = [...log.events].reverse().find(([, t]) => t.startsWith('sensor:run off'))
    if (!on || !off) continue
    const raw = rawOf(w, sensors.waistRawCols)
    const ss = appSecs(raw, on[0] + 60, off[0])
    const sub = emptySub()
    for (const seg of segmentsOf(ss)) slideChanges(sub, seg)
    return { sub, min: (off[0] - on[0] - 60) / 60, note: `${f}（腰の iPhone の生の値 ${w.length} 行）` }
  }
  return '腰の iPhone の生の値（waistRaw）がある 2026-11-14 の記録がない'
}

// RBDS の人（RBDSinfo の Level・Gender）
function rbdsPeople(ids: string[]): string {
  const f = existsSync(RBDS!) ? readdirSync(RBDS!).find((x) => x.startsWith('RBDSinfo')) : undefined
  if (!f) return '（RBDSinfo がない）'
  const t = readFileSync(join(RBDS!, f), 'utf8').split('\n').map((l) => l.split('\t'))
  const h = t[0]
  const [iF, iL, iG] = ['FileName', 'Level', 'Gender'].map((n) => h.indexOf(n))
  const rows = ids.map((id) => t.find((r) => r[iF] === `${id}static.txt`)).filter((r): r is string[] => !!r)
  const count = (i: number) => {
    const c: Record<string, number> = {}
    for (const r of rows) c[r[i]] = (c[r[i]] ?? 0) + 1
    return Object.entries(c).map(([k, v]) => `${k} ${v}`).join('・')
  }
  return `${rows.length} 人（${count(iL)}、${count(iG)}。RBDSinfo の Level・Gender）`
}

it('腰スマホのアプリの値で、ゆれの中で拾える、いちばん小さい変化', () => {
  if (!RBDS) {
    console.log('RBDS_DIR がないので飛ばした')
    return
  }
  const runs = listRuns()
  const failed: string[] = []
  // 速さを変えたときの見積もりに使う、前半の基準と後半の値（印の点・L0 と L2）。かぎ：人/速さ/段
  const HALF = new Map<string, { base: Vals; test: AppSec[]; testMed: Vals }>()
  // 作った崩れの変わり（③ と同じ5つの扱い）。かぎ：走り方/速さ/扱い → 人ごとの変わり
  const FORMCH = new Map<string, Record<string, number[]>>()
  const formKeys = FORMS.filter((f) => f.kind === 'stance')
  for (const [id, sp] of runs) {
    let body
    let F0
    try {
      body = bodyJob(RBDS, id, sp)
      F0 = loadForces(RBDS, id, sp)
    } catch (err) {
      failed.push(`${id} 秒速${Number(sp) / 10}m：${(err as Error).message}`)
      continue
    }
    const subj = Number(id.slice(4))
    const s1 = subj * 10 + SPEEDS.indexOf(sp) + 1 // 基準の雑音の種
    const s2 = s1 + 500 // 比べる走りの雑音の種（別にする）
    const normal = makeForm(body, F0, FORMS[0], Number(sp) / 10)
    const [a0, b0] = normal.checks.span
    const mid = (a0 + b0) / 2
    const sms: Record<PointKey, SmoothRun> = {
      mk: smoothRun(body.run, CUT),
      rg: smoothRun(runFromPoint(body.psisRigid, body.run.R, body.run.fps), CUT),
    }
    for (const pt of POINTS) {
      const sm = sms[pt.key]
      const secsOf = (how: { off?: V3; mount?: Mount }, seed: number) => appSecs(phoneOf(sm, how, seed), a0, b0)
      const sub = (lv: LevelKey) => subOf(`${pt.key}/${lv}/${sp}`, id)
      const base0 = baseOf(secsOf({}, s1), mid)
      const t0 = testOf(secsOf({}, s2), mid)
      addChanges(sub('L0'), base0, t0)
      for (const off of SHIFTS) addChanges(sub('L1'), base0, testOf(secsOf({ off }, s2), mid))
      const base2 = baseOf(secsOf({ mount: SNUG }, s1), mid)
      const t2 = testOf(secsOf({ mount: SNUG }, s2), mid)
      addChanges(sub('L2'), base2, t2)
      addChanges(sub('L2a'), base2, testOf(secsOf({ mount: scaleF(SNUG, 0.8) }, s2), mid))
      addChanges(sub('L2b'), base2, testOf(secsOf({ mount: scaleF(SNUG, 1.25) }, s2), mid))
      addChanges(sub('L3'), baseOf(secsOf({ mount: LOOSE }, s1), mid), testOf(secsOf({ mount: LOOSE }, s2), mid))
      if (pt.key === 'mk') {
        HALF.set(`${id}/${sp}/L0`, { base: base0, test: t0, testMed: medOf(t0) })
        HALF.set(`${id}/${sp}/L2`, { base: base2, test: t2, testMed: medOf(t2) })
      }
    }
    // ---- 作った崩れ（③ と同じ5つの扱い。種は ③ と同じで、ふつうと崩れで同じ） ----
    const outN = blenderOut({ bin: BIN, dir: join(DIR, 'forms'), work: DIR, job: normal.job, tag: `${id}T${sp}-normal`, script: 'sim/blender/body.py' })
    const off = skinOffOf(body.run, outN.v3('patch'))
    const appsN = appsOf(body.run, F0, null, off, a0, b0, s1)
    for (const spec of formKeys) {
      let form
      try {
        form = makeForm(body, F0, spec, Number(sp) / 10)
      } catch (err) {
        failed.push(`${id} 秒速${Number(sp) / 10}m ${spec.name}：${(err as Error).message.split('\n')[0]}`)
        continue
      }
      const [f0, f1] = form.checks.span
      const apps = appsOf(body.run, form.F, form.R0, off, f0, f1, s1)
      for (const v of VARIANTS) {
        const key = `${spec.key}/${sp}/${v.k}`
        let r = FORMCH.get(key)
        if (!r) FORMCH.set(key, (r = Object.fromEntries(APP_KEYS.map((k) => [k.k, [] as number[]]))))
        for (const k of APP_KEYS) {
          const x = apps[v.k]?.[k.k]
          const y = appsN[v.k]?.[k.k]
          if (x !== undefined && y !== undefined) r[k.k].push(x / y - 1)
        }
      }
    }
  }
  expect(POOLS.size).toBeGreaterThan(0)
  const ids = [...new Set(runs.map((r) => r[0]))]
  const all = (pt: PointKey, lv: LevelKey) => merge(...SPEEDS.map((sp) => POOLS.get(`${pt}/${lv}/${sp}`)))

  say('# 腰スマホのアプリの値で、ゆれの中で拾える、いちばん小さい変化（仮想実験 sim/blender-phone-form.sim.ts）')
  say()
  say(`研究データ（RBDS：Fukuchi 2017、トレッドミル。${rbdsPeople(ids)}）× 3つの速さのふつうの走りを、仮想の腰スマホ（sim/phone-data.ts・sim/wobble.ts）からアプリのコード` +
    '（signal.ts の estimate・sink.ts の hipSink・センサーランの waistGait）に通した。**主な結果は、作った崩れによらない「ふつうの走りどうしの変わりの幅」**。' +
    'これは「これより小さい変化は、ゆれに埋もれて拾えない」**下の端**で、「これより大きければ拾える」ではない（本人の記録のふつうの幅は、同じ決め方でもっと広い：3節）。' +
    `${failed.length ? `使えなかった：${failed.join('、')}` : ''}`)
  say()
  say('## 決め方')
  say()
  say('- 同じ人・同じ速さの走り（約28秒）を前半と後半に分け、前半の1秒の値（約9つ）の真ん中を基準にした（アプリが本人の走り出しを基準にするのと同じ形）。比べるのは後半の値で、窓が前半にかからないもの')
  say(`- 2つの見方：**1秒の値**（窓1つ。アプリの1秒の値は直近 ${PHONE.window} 秒、接地の割合・上下の加速度の山は WAIST_SIT と同じ ${WAIST_SIT.window} 秒の窓。腰スマホのモードの接地の割合は ${PHONE.window} 秒の窓）と、**${MED_N}秒の真ん中**（続けて ${MED_N} 秒の1秒の値の真ん中。本人の記録の崩しの区間で値が出た秒と同じくらい）`)
  say('- 「x% の幅」＝ ふつうの走りどうしの変わりの x% の点 〜 (100 − x)% の点。**窓ごとの割合**で、この外に出る窓が、ふつうの走りで向きごとに x% 以下。続けて越えた回数や、声の回数ではない（3節に、本人の記録で声の回数に直したものを出した）')
  say('- 雑音の段：L0 スマホの雑音だけ（かたく付けたまま）／L1 付け直し（基準は元の場所、比べる走りを右・左・上・下へ 3cm か後ろへ 2cm ずらす。5通りをまとめる）／' +
    'L2 ふつうに締めたベルト（基準と比べる走りで同じベルト。ベルトが変わらない場合）／L2a・L2b 比べる走りだけ、ベルトのばねの固有の周波数を 0.8 倍・1.25 倍（締め具合が変わる場合）／' +
    'L3 ゆるいポーチ（参考：揺れのモデルの決まった応答による作り物の見込みが強い）。ベルト・ポーチの支点は phone-wobble.sim.ts と同じ置き方（スマホの点はどの段でも同じ場所）。基準と比べる走りで、雑音の乱数の種は別')
  say('- 人の中のばらつき（歩ごとの揺れ）は、前半と後半が別の歩なので入る。人どうしのばらつきは入らない（同じ人の基準からの変わりだけを見る）')
  say(`- 端の確からしさ：人を単位に ${BOOT} 回引き直した、帯の端の 2.5〜97.5%（〔 〕）。速さごとの幅は 28 人、7秒の真ん中は1本の走りから2つしか取れないので、端は数人で決まる。3つの速さをまとめた幅を主にした`)
  say()

  // ---- 1. 主な結果 ----
  for (const pt of POINTS) {
    say(`## 1. ふつうの走りどうしの変わりの幅：${pt.name}`)
    say()
    say(`3つの速さをまとめた。各欄は「1秒の値｜${MED_N}秒の真ん中」の 5% の幅（窓ごとに、外に出る割合が向きごとに 5% 以下）。最後の行は値の数（ピッチの1秒の値／${MED_N}秒の真ん中）。値の数は値ごとに違う（下の表）。`)
    say()
    say(`| 値 | ${LEVELS.map((l) => l.name).join(' | ')} |`)
    say(`|---|${LEVELS.map(() => '---').join('|')}|`)
    for (const k of KEYS) say(`| ${k.name} | ${LEVELS.map((l) => { const p = all(pt.key, l.key); return `${bandCell(flat(p, 'one', k.k), 0.05)}｜${bandCell(flat(p, 'm7', k.k), 0.05)}` }).join(' | ')} |`)
    say(`| （数） | ${LEVELS.map((l) => { const p = all(pt.key, l.key); return `${flat(p, 'one', 'cad').length}／${flat(p, 'm7', 'cad').length}` }).join(' | ')} |`)
    say()
  }
  say(`### 印の点・L2：端の確からしさと値の数（3つの速さをまとめた。${MED_N}秒の真ん中）`)
  say()
  say('| 値 | 5% の幅 | 下の端〔人を引き直した 2.5〜97.5%〕 | 上の端〔同じ〕 | 1% の幅 | 値の数（1秒の値／7秒の真ん中） |')
  say('|---|---|---|---|---|---|')
  {
    const p = all('mk', 'L2')
    for (const k of KEYS) {
      const xs = flat(p, 'm7', k.k)
      const b = bootBand(p, 'm7', k.k, 0.05)
      say(`| ${k.name} | ${bandCell(xs, 0.05)} | ${b ? `〔${pct(b.lo[0])}〜${pct(b.lo[1])}〕` : '-'} | ${b ? `〔${pct(b.hi[0])}〜${pct(b.hi[1])}〕` : '-'} | ${bandCell(xs, 0.01)} | ${flat(p, 'one', k.k).length}／${xs.length} |`)
    }
  }
  say()
  say('- 1% の幅は、端の数個で決まるので、あらい。腰の沈み込みは、走っている秒で沈み込みが測れたときだけ値が出るので、数が少ない。L3 はピッチも欠ける（数は上の表）')
  say()
  say(`### 印の点・L2 の、速さごとの 5% の幅（1秒の値｜${MED_N}秒の真ん中。〔 〕は ${MED_N}秒の真ん中の上下の端の、人を引き直した 2.5〜97.5%）`)
  say()
  say(`| 値 | ${SPEEDS.map((sp) => `秒速${Number(sp) / 10}m`).join(' | ')} |`)
  say(`|---|${SPEEDS.map(() => '---').join('|')}|`)
  for (const k of KEYS) {
    const cells = SPEEDS.map((sp) => {
      const p = POOLS.get(`mk/L2/${sp}`)
      if (!p) return '-'
      const b = bootBand(p, 'm7', k.k, 0.05)
      return `${bandCell(flat(p, 'one', k.k), 0.05)}｜${bandCell(flat(p, 'm7', k.k), 0.05)}${b ? ` 〔下 ${pct(b.lo[0])}〜${pct(b.lo[1])}・上 ${pct(b.hi[0])}〜${pct(b.hi[1])}〕` : ''}`
    })
    say(`| ${k.name} | ${cells.join(' | ')} |`)
  }
  say()

  // ---- 速さが変わっただけ ----
  say('## 速さが変わっただけの、ふつうの走りどうしの変わり（印の点）')
  say()
  say('基準を速さ A の前半、比べる走りを速さ B の後半にした。行の「秒速 a m から」は、もとの速さ A。±5%・±10% は、となりの速さ（1 m/s 差）とのあいだを直線でなぞった見積もり：' +
    '比べる値 ＝ 速さ A の後半の1秒の値 ×（1 ＋ f ×（速さ B の後半の真ん中 ÷ 速さ A の後半の真ん中 − 1））、f ＝ 変える割合 × A ÷ |B − A|（研究データは3つの速さしかないため）。' +
    '相手の速さで値がない人は、その値では数えない。各欄は「1秒の値の変わりの真ん中・速さ A のふつうどうしの 5% の幅（1秒の値）の外に出た割合（上下を合わせて）」。速さが変わらなければ、外に出る割合は 約10%。')
  say()
  const CHANGES: { label: string; a: string; b: string; p: number | null }[] = [
    { label: '秒速2.5m から 3.5m（+40%）', a: '25', b: '35', p: null }, { label: '秒速3.5m から 2.5m（−29%）', a: '35', b: '25', p: null },
    { label: '秒速3.5m から 4.5m（+29%）', a: '35', b: '45', p: null }, { label: '秒速4.5m から 3.5m（−22%）', a: '45', b: '35', p: null },
    { label: '秒速2.5m から +5%', a: '25', b: '35', p: 0.05 }, { label: '秒速2.5m から +10%', a: '25', b: '35', p: 0.1 },
    { label: '秒速3.5m から +5%', a: '35', b: '45', p: 0.05 }, { label: '秒速3.5m から +10%', a: '35', b: '45', p: 0.1 },
    { label: '秒速3.5m から −5%', a: '35', b: '25', p: 0.05 }, { label: '秒速3.5m から −10%', a: '35', b: '25', p: 0.1 },
    { label: '秒速4.5m から −5%', a: '45', b: '35', p: 0.05 }, { label: '秒速4.5m から −10%', a: '45', b: '35', p: 0.1 },
  ]
  for (const lv of ['L0', 'L2'] as const) {
    say(`### ${LEVELS.find((l) => l.key === lv)!.name}`)
    say()
    say(`| 速さの変わり | ${KEYS.map((k) => k.name).join(' | ')} |`)
    say(`|---|${KEYS.map(() => '---').join('|')}|`)
    for (const c of CHANGES) {
      const sub = emptySub()
      for (const id of ids) {
        const A = HALF.get(`${id}/${c.a}/${lv}`)
        const B = HALF.get(`${id}/${c.b}/${lv}`)
        if (!A || !B) continue
        if (c.p === null) addChanges(sub, A.base, B.test)
        else {
          const vA = Number(c.a) / 10
          const vB = Number(c.b) / 10
          const f = (c.p * vA) / Math.abs(vB - vA)
          const scale: Vals = {}
          for (const k of KEYS) if (A.testMed[k.k] && B.testMed[k.k]) scale[k.k] = 1 + f * (B.testMed[k.k] / A.testMed[k.k] - 1)
          addChanges(sub, A.base, A.test, scale)
        }
      }
      const same = POOLS.get(`mk/${lv}/${c.a}`)
      const cells = KEYS.map((k) => {
        const xs = sub.one[k.k]
        if (!xs.length) return '-'
        const [lo, hi] = band(flat(same, 'one', k.k), 0.05)
        return `${pct(med(xs))}・${fx((xs.filter((x) => x < lo || x > hi).length / xs.length) * 100, 0)}%`
      })
      say(`| ${c.label} | ${cells.join(' | ')} |`)
    }
    say()
  }
  // Van Hooren の同じ人の本物の速さの変化
  {
    say('### 本物の速さの変化（Van Hooren 2024 の同じ人の 5つの速さ。印の点）')
    say()
    const VH_SKIP = new Set(['Sub_06_278ms', 'Sub_12_4ms', 'Sub_18_5ms'])
    const find = (id: string, k: string) => (VH_SKIP.has(`${id}_${k}`) ? null : [join(VH, `${id}_${k}.c3d`), join(VH, `${id}_${k.replace('ms', '')}.c3d`)].find((x) => existsSync(x)) ?? null)
    const PAIRS = [{ a: '278ms', b: '3ms', name: '秒速2.78m から 3.0m' }, { a: '333ms', b: '3ms', name: '秒速3.33m から 3.0m' }]
    const res: { name: string; lv: string; sub: Sub; same: Sub; belt: number[]; n: number }[] = []
    const skipped: string[] = []
    if (existsSync(VH)) {
      for (const pr of PAIRS)
        for (const lv of ['L0', 'L2'] as const) res.push({ name: pr.name, lv, sub: emptySub(), same: emptySub(), belt: [], n: 0 })
      for (let s = 1; s <= 19; s++) {
        const id = `Sub_${String(s).padStart(2, '0')}`
        for (const pr of PAIRS) {
          const fa = find(id, pr.a)
          const fb = find(id, pr.b)
          if (!fa || !fb) {
            skipped.push(`${id} ${pr.name}：ファイルがないか印の欠けで除く`)
            continue
          }
          const A = loadVh(fa)
          const B = loadVh(fb)
          if (typeof A === 'string' || typeof B === 'string') {
            skipped.push(`${id} ${pr.name}：${typeof A === 'string' ? A : B}`)
            continue
          }
          const smA = smoothRun(A.run, CUT)
          const smB = smoothRun(B.run, CUT)
          const midA = (A.t0 + A.t1) / 2
          const midB = (B.t0 + B.t1) / 2
          for (const lv of ['L0', 'L2'] as const) {
            const how = lv === 'L0' ? {} : { mount: SNUG }
            const r = res.find((x) => x.name === pr.name && x.lv === lv)!
            const baseA = baseOf(appSecs(phoneOf(smA, how, s * 10 + 1, Math.max(0.05, A.t0 - 6), A.t1), A.t0, A.t1), midA)
            addChanges(r.same, baseA, testOf(appSecs(phoneOf(smA, how, s * 10 + 2, Math.max(0.05, A.t0 - 6), A.t1), A.t0, A.t1), midA))
            addChanges(r.sub, baseA, testOf(appSecs(phoneOf(smB, how, s * 10 + 2, Math.max(0.05, B.t0 - 6), B.t1), B.t0, B.t1), midB))
            if (lv === 'L0') r.belt.push(B.belt / A.belt - 1)
            r.n++
          }
        }
      }
    }
    if (!res.some((r) => r.n)) say('Van Hooren の研究データがない（VH_DIR）ので飛ばした。')
    else {
      say('同じ決め方（基準＝速さ A の走りの前半、比べる値＝速さ B の走りの後半。走りは約60秒）。「外」は、同じ人たちの速さ A の前半と後半の 5% の幅（1秒の値）の外に出た割合（上下を合わせて）。')
      say()
      say(`| 速さの変わり | 段 | 人 | ベルトの速さの変わり（真ん中） | ${KEYS.map((k) => k.name).join(' | ')} |`)
      say(`|---|---|---|---|${KEYS.map(() => '---').join('|')}|`)
      for (const r of res) {
        if (!r.n) continue
        const cells = KEYS.map((k) => {
          const xs = r.sub.one[k.k]
          if (!xs.length) return '-'
          const [lo, hi] = band(r.same.one[k.k], 0.05)
          return `${pct(med(xs))}・${fx((xs.filter((x) => x < lo || x > hi).length / xs.length) * 100, 0)}%`
        })
        say(`| ${r.name} | ${r.lv} | ${r.n} | ${pct(med(res.find((x) => x.name === r.name && x.lv === 'L0')!.belt))} | ${cells.join(' | ')} |`)
      }
      say()
      if (skipped.length) say(`- 使えなかった：${skipped.join('、')}`)
    }
    say()
  }
  say('- 速さが変わると、ふつうの走りのままでも値が動く。腰スマホで変化を言うなら、速さ（足首のセンサー・GPS）を見張って、速さが変わった秒は比べない（WAIST_SIT の speedTol と同じ考え）か、速さごとの基準が要る')
  say()

  // ---- 2. 作った崩れ ----
  say('## 2. 作った崩れ（③）の変わりと、ふつうの幅')
  say()
  say('③（sim/result-blender-form.md）と同じ作り方・同じ5つの扱い（G・W × 印の点・皮膚の点、重心だけ）・同じ雑音の種で、作った崩れの区間の値（1秒の値の真ん中）の、同じ人のふつうに対する変わり（人の真ん中）を出し、' +
    `5つのいちばん小さい〜大きいが、上の印の点の ${MED_N}秒の真ん中の 5% の幅（同じ速さ）より「5つとも大きい（向き）／5つとも小さい／またぐ」かだけを書いた。当たった割合は出さない。「着地を前に」は根拠がないので入れない。` +
    '比べる幅は L0・L1・L2 の3つ（L0／L1／L2 の順）。3つで言い方が違う欄は「（段で変わる）」と書いた。')
  say()
  say('「比べない」：ブレーキ（全部の型）と、ピッチを変える型の上下の加速度の山。③ で作り方が本物を説明していなかった（限界）。')
  say()
  say('作った崩れの変わりは「区間の真ん中が人の真ん中でどれだけ動くか」で、ふつうの幅は「1つの区間の真ん中が、ゆれでどれだけ動くか」。作った変わりが幅より大きくても、人によっては幅の中に入る（人ごとの割合は出していない）。' +
    '**安定して「大きい」のは、作るときに入れた比（目標）と、その算数で決まる値だけ**（下の表の2行め）。')
  say()
  const cls = (lo: number, hi: number, b: [number, number]) =>
    !Number.isFinite(b[0]) || !Number.isFinite(b[1]) ? '-' : lo > b[1] ? '大きい（+）' : hi < b[0] ? '大きい（−）' : lo >= b[0] && hi <= b[1] ? '小さい' : 'またぐ'
  const MARK: Record<keyof App, string> = {
    cad: 'ピッチを変える型は目標', eff: '目標（接地）に近い', duty: '目標（接地とピッチ）の算数に近い', peak: 'ピッチを変えない型は目標（力の山）に近い',
    bounce: '作り方から決まる（2回積分）', braking: '比べない', sink: '作り方から決まる（2回積分）',
  }
  say(`| 走り方（速さ） | ${APP_KEYS.map((k) => k.name).join(' | ')} |`)
  say(`|---|${APP_KEYS.map(() => '---').join('|')}|`)
  say(`| （値の出どころ） | ${APP_KEYS.map((k) => MARK[k.k]).join(' | ')} |`)
  for (const spec of formKeys)
    for (const sp of SPEEDS) {
      const cells = APP_KEYS.map((k) => {
        const xs = VARIANTS.map((v) => med(FORMCH.get(`${spec.key}/${sp}/${v.k}`)?.[k.k] ?? []))
        if (xs.some((x) => !Number.isFinite(x))) return '-'
        const lo = Math.min(...xs)
        const hi = Math.max(...xs)
        if (Math.max(Math.abs(lo), Math.abs(hi)) < 0.001) return '0（作り方で変えない）'
        if (k.k === 'braking' || (k.k === 'peak' && spec.fp !== 1)) return '比べない'
        const cs = (['L0', 'L1', 'L2'] as const).map((lv) => cls(lo, hi, band(flat(POOLS.get(`mk/${lv}/${sp}`), 'm7', k.k), 0.05)))
        return `${cs.join('／')}${new Set(cs).size > 1 ? '（段で変わる）' : ''}`
      })
      say(`| ${spec.name}（秒速${Number(sp) / 10}m） | ${cells.join(' | ')} |`)
    }
  say()

  // ---- 3. 本人の記録 ----
  say('## 3. 本人の記録')
  say()
  const real = real1109()
  const v25 = POOLS.get('mk/L2/25')
  const v2 = all('mk', 'L2')
  if (typeof real === 'string') say(`- 2026-11-09 の記録が読めなかった：${real}`)
  else {
    say('### 2026-11-09（腰の iPhone・ウエストポーチ、トレッドミル 時速 約9km）')
    say()
    say(`- 1秒の値は、記録の生の値を今のコードで出し直した（仮想の走りと同じ道。③ はアプリが記録した1秒の値を使ったので、数が少し違う）。生の値は、いまの決まり（\`src/modes/phone/axes.ts\`）にそろえてから通した（印のない前の記録なので、角速度の並びと加速度の符号を直した。ブレーキはジャイロで向きを直すので、直す前と値が変わる）`)
    say(real.jump ? `- 時計：ジャンプの「はい」から記録で大きく動き始めるまで ${fx(real.jump.d, 2)} 秒（目立ち ${fx(real.jump.strength, 0)}）。跳ぶまでの 0.55 秒を引いた ${fx(real.offset, 2)} 秒を、スマホの時計のずれとして入れた（npm run grade の --phone-offset）` : '- 時計：ジャンプが見つからず、確かめられない')
    say(`- 基準（崩しの区間の変わり用）：最初のふつうの始めの ${BASE_SKIP} 秒を除いた ${real.baseN} 秒の真ん中（npm run grade と同じ）`)
    say()
    say(`#### 幅（1 と同じ決め方：続いた1秒の値の ${BASE_N} 秒の真ん中を基準にし、窓が重ならないところからの1秒の値と ${MED_N}秒の真ん中。1秒ずつずらす）`)
    say()
    say(`「全部」は最初のふつう（基準の秒）・戻し・崩しのあとのふつう（残り）、「残り」は崩しのあとのふつう（約 ${fx(real.restMin, 0)} 分）だけ。各欄は 5% の幅（1秒の値｜${MED_N}秒の真ん中）。比は ${MED_N}秒の真ん中の幅（上の端 − 下の端）の、仮想の幅に対する比。`)
    say()
    say(`| 値 | 本人・全部 | 本人・残り | 仮想（秒速 2.5m、印の点、L2） | 仮想（3つの速さ、印の点、L2） | 比（全部 ÷ 仮想 2.5m） | 比（残り ÷ 仮想 2.5m） |`)
    say('|---|---|---|---|---|---|---|')
    const wid = (xs: number[]) => {
      const [a, b] = band(xs, 0.05)
      return b - a
    }
    for (const k of KEYS) {
      const vm = flat(v25, 'm7', k.k)
      say(`| ${k.name} | ${bandCell(real.simAll.one[k.k], 0.05)}｜${bandCell(real.simAll.m7[k.k], 0.05)} | ${bandCell(real.simRest.one[k.k], 0.05)}｜${bandCell(real.simRest.m7[k.k], 0.05)} | ` +
        `${bandCell(flat(v25, 'one', k.k), 0.05)}｜${bandCell(vm, 0.05)} | ${bandCell(flat(v2, 'one', k.k), 0.05)}｜${bandCell(flat(v2, 'm7', k.k), 0.05)} | ` +
        `${fx(wid(real.simAll.m7[k.k]) / wid(vm), 2)} | ${fx(wid(real.simRest.m7[k.k]) / wid(vm), 2)} |`)
    }
    say()
    say('- 決め方をそろえても、本人のふつうの幅は仮想の幅より広い値が多い（上の比）。**理由は分からない**（候補：実機のスマホの雑音・付け方・ポーチの揺れが仮想のモデルより大きい、本人の歩ごとのばらつき、トレッドミルのベルトの速さのゆれ。どれも確かめていない）。' +
      '仮想の幅は、拾える変化の下の端としてだけ使う')
    say()
    say(`#### 崩しの区間と戻しの区間の変わり（基準：最初のふつう）`)
    say()
    say(`（　）は、基準に対するふつうの ${MED_N}秒の真ん中の 5% の幅（全部のふつう＝戻し・残り）より 大きい（向き）／小さい。区間の値は値が出た秒の真ん中で、${MED_N} 秒前後。`)
    say()
    say(`| 区間 | 値が出た秒 | ${KEYS.map((k) => k.name).join(' | ')} |`)
    say(`|---|---|${KEYS.map(() => '---').join('|')}|`)
    let cells = 0
    let big = 0
    for (const r of real.rows) {
      const cs = KEYS.map((k) => {
        const x = r.ch[k.k]
        if (x === undefined) return '-'
        const [lo, hi] = band(real.gAll.m7[k.k], 0.05)
        if (!Number.isFinite(lo)) return pct(x)
        if (r.kind === 'drill') {
          cells++
          if (x > hi || x < lo) big++
        }
        return `${pct(x)}（${x > hi ? '大きい +' : x < lo ? '大きい −' : '小さい'}）`
      })
      say(`| ${r.label} | ${r.n} | ${cs.join(' | ')} |`)
    }
    say()
    say(`| 幅 | ${KEYS.map((k) => k.name).join(' | ')} |`)
    say(`|---|${KEYS.map(() => '---').join('|')}|`)
    say(`| 全部のふつう（戻し・残り）${MED_N}秒の真ん中 5% | ${KEYS.map((k) => bandCell(real.gAll.m7[k.k], 0.05)).join(' | ')} |`)
    say(`| 残りだけ ${MED_N}秒の真ん中 5% | ${KEYS.map((k) => bandCell(real.gRest.m7[k.k], 0.05)).join(' | ')} |`)
    say()
    say(`- 崩しの区間の欄 ${cells} のうち「大きい」は ${big}。上下 5% ずつで見るので、崩しが何もなくても、たまたまの「大きい」がおよそ ${fx(cells * 0.1, 0)} 欄出る`)
    if (real.sinkGap.length) say(`- 腰の沈み込みは、基準のあとの戻しの区間で ずっと ${pct(Math.min(...real.sinkGap))}〜${pct(Math.max(...real.sinkGap))} ずれている（基準の区間より低い）。崩しの区間の沈み込みの変わりは、このずれと分けられない`)
    say('- 付け方の「ゆるい」の判定（MOUNT.looseGyroHf）は、しっかり付けた実機でも越える線（src/modes/phone/params.ts の説明：本人がゆるくなかったと確かめた走りで「ゆるい」と言った）なので、この記録でゆるかった証拠ではない')
    say('- 本人は1人・わざとの崩し・1区間 値が出た秒は 7〜8 秒。崩しは時速 約9km（秒速 2.5m 付近）')
    say(`- **WAIST_SIT の線（接地の割合 +${WAIST_SIT.dutyPct}%・山 ${WAIST_SIT.peakPct}%）は、この記録（11-09・10-19 の腰落ち）で決めた値なので、ここで線を越えても別の証拠にならない**`)
    say()
    // 仮想の幅を線にしたときの、本人のふつうでの外れた声の回数
    say(`#### 仮想の幅を線にしたときの、本人のふつう（崩しのあとのふつう）での外れた声の回数`)
    say()
    say(`しくみと同じ決まり：1秒ごとに、直近 ${WAIST_SIT.window} 秒の1秒の値の変わり（基準：最初のふつう）の平均が線を越えたら声、同じ値は 30 秒あける。線は、仮想（3つの速さ、印の点、L2）の1秒の値の 5% の幅の端。`)
    say()
    say(`| 値 | 線（下〜上） | 10分あたりの回数 |`)
    say('|---|---|---|')
    const restS = real.restSecs.filter((s) => s.v.cad !== undefined)
    const minutes = restS.length / 60
    for (const k of KEYS) {
      const [lo, hi] = band(flat(v2, 'one', k.k), 0.05)
      const b = real.base[k.k]
      if (!b || !Number.isFinite(lo)) continue
      let last = -Infinity
      let n = 0
      for (let i = 0; i < restS.length; i++) {
        const win = restS.filter((s) => s.end > restS[i].end - WAIST_SIT.window && s.end <= restS[i].end).map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined)
        if (win.length < 4) continue
        const m = win.reduce((p, c) => p + c, 0) / win.length / b - 1
        if ((m > hi || m < lo) && restS[i].end - last >= 30) {
          n++
          last = restS[i].end
        }
      }
      say(`| ${k.name} | ${pct(lo)}〜${pct(hi)} | ${fx((n / minutes) * 10, 1)} |`)
    }
    say()
    say(`- 本人のふつう（値が出た ${fx(minutes, 0)} 分）で数えた。仮想の幅を線にすると、本人のふつうでは外れた声がこれだけ出る。基準は最初のふつうで、本人の値は基準のあと少しずつずれる（上の「残りだけ」の幅が 0 を中心にしていない値がある）ので、回数にはそのずれも入る。30 秒あけるので、10分あたり 20 回が上限`)
    say()
  }
  {
    const r14 = real1114()
    say('### 2026-11-14（外のセンサーランの腰の iPhone。参考）')
    say()
    if (typeof r14 === 'string') say(`- ${r14}`)
    else {
      say(`- ${r14.note}。走っている約 ${fx(r14.min, 0)} 分（走り出しの 60 秒を除く）。外なので、道の上り下り・速さの変わりも入る（速さは確かめていない）。1 と同じ決め方。生の値は、いまの決まり（\`src/modes/phone/axes.ts\`）にそろえてから通した（印のない前のセンサーランの記録は iOS のウェブとみて直す。推測）`)
      say()
      say(`| 値 | 本人（外）5% の幅（1秒の値｜${MED_N}秒の真ん中） | 仮想（秒速 2.5m、印の点、L2） |`)
      say('|---|---|---|')
      for (const k of KEYS) say(`| ${k.name} | ${bandCell(r14.sub.one[k.k], 0.05)}｜${bandCell(r14.sub.m7[k.k], 0.05)} | ${bandCell(flat(v25, 'one', k.k), 0.05)}｜${bandCell(flat(v25, 'm7', k.k), 0.05)} |`)
    }
    say()
  }

  // ---- 4. params.ts の線 ----
  say('## 4. params.ts の線について、言えること・言えないこと')
  say()
  say('**ここの幅は、いまの線を動かす根拠にも、そのままでよい根拠にもならない。** 線は崩れを言うためのもので、ここで測ったのはふつうの走りのゆれだけ（崩れの大きさは本物で測っていない）。言えるのは、線とゆれの位置関係だけ。')
  say()
  {
    const pc = flat(v2, 'm7', 'cad')
    const [plo] = band(pc, 0.05)
    say(`- ピッチの声（PHONE_LIMITS.cadence.cue：走り始めから ${PHONE_LIMITS.cadence.cue}% 下がったら）：仮想のふつうの ${MED_N}秒の真ん中の下の端は ${pct(plo)}` +
      `${typeof real !== 'string' ? `、本人のふつう（全部）は ${pct(band(real.simAll.m7.cad, 0.05)[0])}` : ''}。−${PHONE_LIMITS.cadence.cue}% はどちらの幅よりも外。ただし速さが −10% 変わるだけでもピッチは下がる（上の「速さが変わっただけ」の −10% の行）。−5% が崩れを言うのに合う線かは、ここでは分からない`)
  }
  if (typeof real !== 'string') {
    const d = band(real.simAll.one.duty, 0.05)
    const p = band(real.simAll.one.peak, 0.05)
    const d7 = band(real.simAll.m7.duty, 0.05)
    const p7 = band(real.simAll.m7.peak, 0.05)
    say(`- WAIST_SIT（接地の割合 +${WAIST_SIT.dutyPct}% 以上かつ山 ${WAIST_SIT.peakPct}% 以下）：本人のふつう（全部、1 と同じ決め方）の 5% の幅の端は、接地の割合の上 ${pct(d[1])}（${MED_N}秒の真ん中 ${pct(d7[1])}）、山の下 ${pct(p[0])}（同じく ${pct(p7[0])}）。` +
      `線は本人の幅の端の${Math.abs(WAIST_SIT.dutyPct / 100 - d[1]) < 0.03 && Math.abs(WAIST_SIT.peakPct / 100 - p[0]) < 0.03 ? 'ごく近く（3% 以内）' : '近く'}にある。線はこの記録の腰落ちで決めた値なので、この比べは線の確かめにならない`)
    const sit = real.rows.filter((r) => r.label === '腰を落とす').map((r) => r.ch.sink).filter((x): x is number => x !== undefined)
    const sb = band(real.gAll.m7.sink, 0.05)
    say(`- 腰の沈み込み：本人の腰落ちの区間の変わりは ${sit.map((x) => pct(x)).join('・')}、ふつう（戻し・残り）の ${MED_N}秒の真ん中の幅は ${pct(sb[0])}〜${pct(sb[1])}。基準のあとずっとずれているので、腰落ちとふつうは沈み込みでは分かれない`)
  }
  say()

  say('## 限界（言えないこと）')
  say()
  say('- 「腰落ちを見つけられる割合は ○%」とは言えない。作った崩れは論文の比で作った動きで、本物の崩れではなく、骨盤と重心の相対の動きの扱いで大きさが変わる（③）。ここで言えるのは、ふつうの走りどうしの幅（1）と、作った変わりがその幅より大きいか小さいか（2）だけ')
  say('- 仮想の幅は拾える変化の下の端で、「これより大きければ拾える」ではない。本人の幅は同じ決め方でも広い（3）')
  say('- 「着地を前に」と腰落ちを言い分けられる／られない、とは言えない（「着地を前に」は根拠がないので入れていない）')
  say('- ブレーキについての結論は出さない（③ の作り方を Van Hooren で試すと向きが外れた。ピッチを変えない型は作り方からブレーキが変わらない）')
  say('- ピッチを変える型（ピッチ −6%、接地 +16%・ピッチ +4%）の上下の加速度の山についての結論は出さない（③ で、ピッチを変えたときの山は作り方が本物を説明していなかった）')
  say('- ジャイロ・向き・左右差が崩れで変わらなかったことは、何の証拠にもならない（③ でそれらを変えていない）。ここでは見ていない')
  say('- 秒速 3.5・4.5m の結果を、本人の記録（秒速 2.5m 付近）で裏付けたとは言えない')
  say('- WAIST_SIT の線は本人の記録で決めたので、本人の記録で当たっても別の証拠にならない')
  say(`- ふつうどうしの幅は、約28秒の走りの前半と後半（基準は1秒の値 約9つの真ん中）で作った。本番の基準（走り出しの数分）より基準が短いので、基準のぶれが幅に多めに入る。${MED_N}秒の真ん中は、1本の走りから2つしか取れない`)
  say('- 研究データはトレッドミルで、外の道の上り下り・路面・風は入っていない。L1〜L3 のスマホの付け方は、仮想のモデル（sim/wobble.ts・phone.sim.ts）')
  say()
  writeFileSync(OUT, lines.join('\n'))
}, 8 * 3600_000)
