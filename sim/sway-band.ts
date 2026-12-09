// 腰スマホのアプリの値の、ふつうの走りどうしのゆれの幅（④ の sim/blender-phone-form.sim.ts と同じ決め方）を、ほかの sim から使うための写し。
// ④ の中身は変えていない（④ を書き直すと結果の作り直しになるため。司令塔の決め 2026-12-01）。決め方を変えるときは、④ とこちらの両方をそろえる
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { V3 } from './rbds'
import { APP_KEYS, BACK, BASE, NOISE, appSecs, med, q, type App, type AppSec } from './form-phone'
import { virtualPhone, type SmoothRun } from './phone-data'
import { trackOf, wobblePhone, type Mount } from './wobble'
import { BASE_SKIP, LAB_SETTLE, type LabSection } from '../src/modes/phone/labValues'
import type { PhoneLog } from '../src/modes/phone/log'
import { currentPhoneLog } from '../src/modes/phone/axes'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { findJump } from '../scripts/treadmill/replay'

export const MED_N = 7 // 続けて何秒の真ん中を「区間の値」とするか（本人の記録の崩しの区間で値が出た秒 7〜8）
export const BASE_N = 9 // 本人の記録に sim と同じ決め方を当てるときの基準の秒（sim の前半の1秒の値の数とそろえる）
export const BOOT = 300 // 人を引き直す回数

// 値：アプリの値（form-phone.ts の APP_KEYS）と、腰スマホのモードの接地の割合（4秒の窓）
export const KEYS: { k: string; name: string }[] = [...APP_KEYS.map((x) => ({ k: x.k as string, name: x.name })), { k: 'duty4', name: '接地の割合（腰スマホのモード、4秒の窓）' }]
export const valOf = (s: AppSec, k: string): number | undefined => (k === 'duty4' ? s.duty4 : s.v[k as keyof App])

export const MM = 0.001
export const DEG = Math.PI / 180
export const mk = (fT: V3, zT: number, gapMm: V3, fR: V3, zR: number, gapDeg: number, leverCm: number): Mount => ({
  fT, zT: [zT, zT, zT], gapT: [gapMm[0] * MM, gapMm[1] * MM, gapMm[2] * MM], fR, zR: [zR, zR, zR], gapR: [gapDeg * DEG, gapDeg * DEG, gapDeg * DEG], lever: [0, 0, -leverCm / 100], rg: 0.045,
})
export const SNUG = mk([17, 17, 15], 0.25, [0, 0, 0], [12, 12, 12], 0.25, 0, 2)
export const LOOSE = mk([8, 8, 7], 0.15, [1.5, 1, 3], [6, 6, 6], 0.15, 2, 4)
export const scaleF = (m: Mount, f: number): Mount => ({ ...m, fT: m.fT.map((x) => x * f) as V3, fR: m.fR.map((x) => x * f) as V3 })

export type Ch = Record<string, number[]>
export const emptyCh = (): Ch => Object.fromEntries(KEYS.map((k) => [k.k, [] as number[]]))
export interface Sub {
  one: Ch // 1秒の値（窓1つ）の、基準からの変わり
  m7: Ch // 続けて MED_N 秒の真ん中の変わり
}
export const emptySub = (): Sub => ({ one: emptyCh(), m7: emptyCh() })
export type Vals = Record<string, number>
export const medOf = (ss: AppSec[]): Vals => {
  const o: Vals = {}
  for (const k of KEYS) {
    const xs = ss.map((s) => valOf(s, k.k)).filter((x): x is number => x !== undefined && Number.isFinite(x))
    if (xs.length) o[k.k] = med(xs)
  }
  return o
}
// 基準：前半（窓の終わり ≤ mid）の1秒の値の真ん中。比べる値：後半（窓の始まり ≥ mid）の1秒の値
export const baseOf = (ss: AppSec[], mid: number) => medOf(ss.filter((s) => s.end <= mid))
export const testOf = (ss: AppSec[], mid: number) => ss.filter((s) => s.end - WAIST_SIT.window >= mid)
// scale を渡したときは、scale にある値だけ（相手の速さで値がない人を「変わらない」と数えない）
export function addChanges(sub: Sub, base: Vals, test: AppSec[], scale?: Vals) {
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
export const band = (xs: number[], x: number): [number, number] => [q(xs, x), q(xs, 1 - x)]
export function phoneOf(sm: SmoothRun, how: { off?: V3; mount?: Mount }, seed: number, from?: number, to?: number): PhoneMeasure[] {
  const o = { ...NOISE, seed, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }
  if (how.mount) {
    const l = how.mount.lever
    return wobblePhone(trackOf(sm, { ...BACK, off: [-l[0], -l[1], -l[2]] }), { mount: how.mount }, BASE, o).ms
  }
  return virtualPhone(sm, how.off ? { ...BACK, off: how.off } : BACK, BASE, o).ms
}

export const rawOf = (rows: (number | null)[][], cols: readonly string[]): PhoneMeasure[] => {
  const [it, ix, iy, iz, igx, igy, igz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  return rows.map((r) => ({ t: r[it] as number, ax: r[ix] as number, ay: r[iy] as number, az: r[iz] as number, gx: (r[igx] as number) ?? undefined, gy: (r[igy] as number) ?? undefined, gz: (r[igz] as number) ?? undefined }))
}
// sim と同じ決め方：続いた1秒の値の列で、BASE_N 秒の真ん中を基準にし、窓が重ならないところから（基準の最後の窓の終わり ＋ WAIST_SIT.window 秒）の
// 1秒の値と、続けて MED_N 秒の真ん中の変わりを集める（1秒ずつずらす）
export function slideChanges(sub: Sub, seg: AppSec[]) {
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
export const segmentsOf = (ss: AppSec[]) => {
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
export interface Real {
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
export function real1109(RUNS_DIR: string): Real | string {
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
