// 仮想実験（腰スマホで、接地が長くなったことを声で知らせられるか）の道具。使うのは sim/phone-contact-cue.sim.ts
//   1回目：記録の生の値を、アプリと同じ見る役（PhoneAnalyzer）と声のしくみに通し、1秒ごとの測った値（有効接地時間・接地の割合・ピッチ）と、
//     アプリが接地の値（values.contact）を作るのに使った中身（基準の接地の割合、その秒を足したか・ためた値を捨てたか）を残す
//   2回目：1回目の秒から接地の値を作り直し（線・作った崩れを変えて）、もう一度しくみに通して、接地の声を数える。
//     作り直しは analyzer.ts の form（直近 PHONE.formHold 秒の、いちばん小さい値）と同じ決め方。崩れなし・同じ基準なら、アプリの値と一致することを確かめる
//   足首のセンサーの接地（sensor/contact.ts の StepDetector）。時計の合わせ方は sim/phone-side-real.sim.ts の直線（line）と同じ（そこから写した）
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CueEngine, type SecondContext, type SecondOut, type Values } from '../src/core/engine'
import { PhoneAnalyzer, PHONE_ITEMS, PHONE_SAY, dutyOf, type PhoneItem, type PhoneSample } from '../src/modes/phone/analyzer'
import { PHONE, PHONE_LIMITS, PHONE_SUSTAIN } from '../src/modes/phone/params'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import type { SpeedTrack } from '../src/modes/phone/speed'
import { currentSensorWaist } from '../src/modes/phone/axes'
import { decodeBlock } from '../src/modes/sensor/log'
import { StepDetector } from '../src/modes/sensor/contact'
import { RUNS, LoggedSpeed, mean, quantile, type GpsRow } from './phone-cadence-speed-lib'

export const median = (xs: number[]) => quantile(xs, 0.5)
export const corr = (a: number[], b: number[]) => {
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

// ---- 1回目：アプリのまま通す ----
// form：その秒、analyzer.ts の form に値を足した（push）・ためた値を捨てた（reset）・どちらもしなかった（skip：判定しない秒）
export interface CSec {
  t: number // しくみの時刻
  tRaw: number // 記録の時刻（秒）
  cad: number | null // 走っていない秒は null
  eff: number | null // 有効接地時間（ms、ならさない）
  eff5: number | null // 同じもので 5Hz でならした値（記録だけの contactMs5）
  duty: number | null // 接地の割合（eff × ピッチ）
  v: number | null // GPS のならした速さ（m/s）
  refDuty: number | null // この秒の基準の接地の割合
  form: 'push' | 'reset' | 'skip'
  values: Values<PhoneItem> // アプリの判定の値
  ready: boolean
}
class ContactRec extends PhoneAnalyzer {
  secs: CSec[] = []
  override second(bucket: PhoneMeasure[], t: number, ctx: SecondContext<PhoneItem>): SecondOut<PhoneSample, PhoneItem> | null {
    const out = super.second(bucket, t, ctx)
    if (!out) return out
    const e = this.lastSecond?.est ?? null
    const ref = this.ref
    const vc = out.values.cadence
    let form: CSec['form'] = 'skip'
    if (vc !== undefined && ref && e) {
      const ok = vc <= PHONE_LIMITS.cadence.cue && this.upShift !== null && this.upShift <= PHONE.upShiftDeg && ref.bounceCm > 0 && ref.duty > 0
      form = ok ? 'push' : 'reset'
    }
    this.secs.push({
      t, tRaw: bucket[bucket.length - 1].t, cad: e ? e.cadence : null, eff: e ? e.contactMs : null, eff5: e ? e.contactMs5 : null, duty: e ? dutyOf(e) : null,
      v: out.sample.speed ?? null, refDuty: ref?.duty ?? null, form, values: { ...out.values }, ready: !!out.ready,
    })
    return out
  }
}
// gps が null なら、トレッドミルと同じく速さを渡さない（速さで止めない）
export function replayContact(ms: PhoneMeasure[], gps: GpsRow[] | null): { secs: CSec[]; refLaterAt: number | null } {
  const an = new ContactRec()
  an.speed = gps ? (new LoggedSpeed(gps) as unknown as SpeedTrack) : null
  const coach = new CueEngine(an, { pause: true, items: ['cadence'] as PhoneItem[], muteOthers: true, holdUnjudged: true, sustain: PHONE_SUSTAIN })
  for (const m of ms) {
    an.feed(m)
    coach.update({ t: m.t, present: true, moving: an.moving, m })
  }
  return { secs: an.secs, refLaterAt: an.refLaterAt }
}

// ---- 接地の値を作り直す（analyzer.ts の form と同じ決め方） ----
// mult：その秒の接地の割合に掛ける（作った崩れ。1 なら崩しなし）。ref：その秒の基準（既定はアプリの基準）
export function contactSeries(secs: CSec[], mult: (s: CSec) => number = () => 1, ref: (s: CSec) => number | null = (s) => s.refDuty): (number | undefined)[] {
  let f: { t: number; c: number }[] = []
  return secs.map((s) => {
    if (s.form === 'skip') return undefined
    if (s.form === 'reset') {
      f = []
      return undefined
    }
    const r = ref(s)
    if (r === null || !(r > 0) || s.duty === null) return undefined
    f.push({ t: s.t, c: ((s.duty * mult(s) - r) / r) * 100 })
    while (f.length && f[0].t <= s.t - PHONE.formHold) f.shift()
    if (f.length >= PHONE.formHold && f.every((x, i) => i === 0 || x.t - f[i - 1].t <= 1)) return Math.min(...f.map((x) => x.c))
    return undefined
  })
}

// ---- 2回目：接地も声にしたとして、しくみに通す ----
class CueAnalyzer {
  items
  say = PHONE_SAY
  offset: number | null = null
  private byT: Map<number, number>
  constructor(secs: CSec[], private contact: (number | undefined)[], line: number) {
    this.items = PHONE_ITEMS.map((s) => (s.key === 'contact' ? { ...s, limits: { ...s.limits, cue: line } } : s))
    this.byT = new Map(secs.map((s, i) => [s.t, i]))
  }
  second(bucket: CSec[], t: number): SecondOut<null, PhoneItem> | null {
    const s = bucket[bucket.length - 1]
    if (!s) return null
    this.offset ??= t - s.t
    const values: Values<PhoneItem> = {}
    if (s.values.cadence !== undefined) values.cadence = s.values.cadence
    const c = this.contact[this.byT.get(s.t)!]
    if (c !== undefined) values.contact = c
    return { sample: null, values, ready: s.ready }
  }
}
// 声にする項目：ピッチと接地（session.ts の PHONE_VOICED に contact を足したとき）。声の時刻は1回目の時刻で返す
export function replayCue(secs: CSec[], contact: (number | undefined)[], line: number): { contact: number[]; cadence: number[] } {
  const an = new CueAnalyzer(secs, contact, line)
  const coach = new CueEngine<CSec, null, PhoneItem>(an, { pause: false, items: ['cadence', 'contact'], muteOthers: true, holdUnjudged: true, sustain: PHONE_SUSTAIN })
  for (let k = 0; k <= 2; k++) coach.update({ t: k, present: true, moving: true })
  const byT = new Map(secs.map((s) => [s.t, s]))
  const t0 = secs[0].t
  const t1 = secs[secs.length - 1].t
  for (let t = t0; t <= t1; t++) coach.update({ t: 3 + t - t0, present: true, moving: true, m: byT.get(t) })
  const off = an.offset ?? 0
  const of = (k: PhoneItem) => coach.cues.filter((c) => c.item === k && !c.lead).map((c) => c.t - off)
  return { contact: of('contact'), cadence: of('cadence') }
}

// ---- 区間（わざと崩した区間など。記録の時刻、秒） ----
export interface Section { key: string; kind: string; name: string; t0: number; t1: number }
// /lab/ の答えつきの記録：出来事の protocol:<key>:start・end
export function labSections(events: [number, string][]): Section[] {
  const out: Section[] = []
  const open = new Map<string, number>()
  for (const [t, e] of events) {
    const m = /^protocol:([a-z0-9]+):(start|end)$/.exec(e)
    if (!m) continue
    if (m[2] === 'start') open.set(m[1], t)
    else if (open.has(m[1])) {
      out.push({ key: m[1], kind: /^normal/.test(m[1]) ? 'normal' : m[1] === 'back' ? 'gap' : 'drill', name: m[1], t0: open.get(m[1])!, t1: t })
      open.delete(m[1])
    }
  }
  return out
}
// トレッドミルの drill の記録（Mac の時計、ミリ秒）を、スマホの記録の wallMs で記録の時刻に直す（sim/phone-side-real.sim.ts の drillSections と同じ）。
// 終わりのない区間（途中でやめた）は、記録の終わりまで
export function drillSections(drillFile: string, phoneFile: string): Section[] {
  const file = join(RUNS, drillFile)
  if (!existsSync(file)) return []
  const L = JSON.parse(readFileSync(join(RUNS, phoneFile), 'utf8')).log
  const it = L.columns.indexOf('t')
  const iw = L.columns.indexOf('wallMs')
  const rows = (L.rows as (number | null)[][]).filter((r) => typeof r[it] === 'number' && typeof r[iw] === 'number')
  if (!rows.length) return []
  const off = median(rows.map((r) => (r[it] as number) - (r[iw] as number) / 1000))
  const tEnd = rows[rows.length - 1][it] as number
  const d = JSON.parse(readFileSync(file, 'utf8'))
  return (d.sections ?? [])
    .filter((s: { start?: number }) => typeof s.start === 'number')
    .map((s: { key: string; kind: string; name: string; start: number; end?: number }) => ({
      key: s.key, kind: s.kind, name: s.name, t0: s.start / 1000 + off, t1: typeof s.end === 'number' && s.end > s.start ? s.end / 1000 + off : tEnd,
    }))
}

// ---- 足首のセンサーの接地（記録の時刻〔スマホの時計〕、秒） ----
export type Stance = [number, number]
function ankleStance(blocks: [number, number, string][], node: number): Stance[] {
  const smp: { t: number; g: [number, number, number]; a: [number, number, number] }[] = []
  const offs: { at: number; off: number }[] = []
  for (const [tp, nd, b64] of blocks) {
    if (nd !== node) continue
    const xs = decodeBlock(b64)
    if (!xs.length) continue
    offs.push({ at: tp, off: tp - xs[0].t / 1000 })
    for (const x of xs) smp.push({ t: x.t / 1000, g: x.g as [number, number, number], a: x.a as [number, number, number] })
  }
  if (smp.length < 500) return []
  smp.sort((p, q) => p.t - q.t)
  // 届いた時刻とセンサーの時刻の差の下側 5%（60 秒ごと）に直線を当てはめ、センサーの時計をスマホの時計に直す
  const bins = new Map<number, number[]>()
  for (const o of offs) {
    const k = Math.floor(o.at / 60)
    if (!bins.has(k)) bins.set(k, [])
    bins.get(k)!.push(o.off)
  }
  const keys = [...bins.keys()].sort((p, q) => p - q)
  const xs = keys.map((k) => k * 60 + 30)
  const ys = keys.map((k) => quantile(bins.get(k)!, 0.05))
  const mx = mean(xs)
  const my = mean(ys)
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  const slope = sxx > 0 ? xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx : 0
  const off0 = median(offs.map((o) => o.off))
  const offOf = (ts: number) => my + slope * (ts + off0 - mx)
  const det = new StepDetector()
  det.running = true
  const out: Stance[] = []
  for (const x of smp) {
    det.sample(x.t, x.g, x.a)
    for (const st of det.steps()) out.push([st.ic + offOf(st.ic), st.to + offOf(st.to)])
  }
  return out.sort((p, q) => p[0] - q[0])
}
// 足首の1歩：接地時間（ms）と、着地から次の反対の足の着地まで（ms。続いていなければ null）。sim/phone-side-real.sim.ts の ankleSteps と同じ選び方
export interface AStep { ic: number; ct: number; step: number | null }
export function ankleSteps(L: { sensors?: { nodes?: { place: string; name?: string }[]; blocks?: [number, number, string][] } }): AStep[] {
  const s = L.sensors ?? {}
  const nodes = s.nodes ?? []
  const one = (place: string) => {
    const i = nodes.findIndex((n) => n.place === place && n.name)
    return i >= 0 && Array.isArray(s.blocks) ? ankleStance(s.blocks, i) : []
  }
  const all = [...one('左足首').map((x) => ({ side: 'L', s: x })), ...one('右足首').map((x) => ({ side: 'R', s: x }))].sort((p, q) => p.s[0] - q.s[0])
  const out: AStep[] = []
  for (let i = 0; i < all.length; i++) {
    const { side, s: st } = all[i]
    const ct = (st[1] - st[0]) * 1000
    if (ct < 100 || ct > 500) continue
    const nx = all[i + 1]
    const ok = nx && nx.side !== side && nx.s[0] - st[0] >= 0.2 && nx.s[0] - st[0] <= 0.6
    out.push({ ic: st[0], ct, step: ok ? (nx.s[0] - st[0]) * 1000 : null })
  }
  return out
}

// 腰のスマホと両足首がそろった走り：rfc-phone-<stamp> と rfc-sensor-<stamp>（同じ名前）、またはセンサーランの腰の生の値（waistRaw）
export interface PairRun { name: string; where: string; ms: PhoneMeasure[]; ankle: AStep[]; sections: Section[] }
export function readLog(file: string) {
  const j = JSON.parse(readFileSync(join(RUNS, file), 'utf8'))
  return j.log ?? j
}
export function sensorWaist(L: { sensors?: Record<string, unknown>; events?: [number, string][] }): PhoneMeasure[] {
  const { sensors } = currentSensorWaist(L.sensors as never, L.events) as { sensors: { waistRaw?: (number | null)[][]; waistRawCols?: string[] } }
  const rows = sensors.waistRaw ?? []
  const cols = sensors.waistRawCols ?? []
  const ix = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  return rows.filter((r) => ix.slice(0, 4).every((i) => num(r[i]))).map((r) => ({
    t: r[ix[0]] as number, ax: r[ix[1]] as number, ay: r[ix[2]] as number, az: r[ix[3]] as number,
    ...(ix.slice(4).every((i) => i >= 0 && num(r[i])) ? { gx: r[ix[4]] as number, gy: r[ix[5]] as number, gz: r[ix[6]] as number } : {}),
  })).sort((a, b) => a.t - b.t)
}
