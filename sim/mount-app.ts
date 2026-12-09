// 腰スマホの付け方のずれの仮想実験（sim/blender-mount.sim.ts）の、アプリに通すところ：腰スマホのモード（PhoneAnalyzer）とセンサーランの腰（WaistSit）に
// 1秒ずつ通し（較正あり・なし）、15分のふつうの走りの続きに崩れの区間を枝分かれさせ、線を越えたかを数える。体と付け方は sim/mount-lib.ts
import { T_NORMAL, T_REMOUNT, T_SECTION, TREATS, phoneSeg, sourcesOf, type Combo, type PersonRun, type Treat } from './mount-lib'
import { HIP_REF } from '../src/core/params'
import type { SecondContext } from '../src/core/engine'
import { PhoneAnalyzer, dutyOf, type PhoneItem } from '../src/modes/phone/analyzer'
import { PHONE, PHONE_LIMITS } from '../src/modes/phone/params'
import type { Estimate, PhoneMeasure } from '../src/modes/phone/signal'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { WaistSit, waistGait, type WaistGait } from '../src/modes/sensor/waistSit'

// ---- アプリに通す（較正あり：PhoneAnalyzer・WaistSit をそのまま。較正なし：基準を走り始めの1回に固定し、上向きの止め・付け方の確認を切る） ----
export interface SecRec {
  t: number
  e: Pick<Estimate, 'contactMs' | 'cadence' | 'bounceCm'> | null
  sink: number | null
  judged: boolean // 較正あり：腰スマホのモードが、この秒の接地・上下動を判定した（基準あり・付け方の問題なし・上向き 5° 以内・ピッチが線の内）
  stopped: boolean // 較正あり：付け方の確認で走りの判定を止めた後
  upSkip: boolean // 較正あり：上向きの傾きで止めた
  contact?: number // 較正あり：values.contact（直近 formHold 秒のいちばん小さい値、%）
  bounce?: number
  wg: WaistGait | null
  sitOn: { dutyPct: number | null; peakPct: number | null; sit: 0 | 1 | null; skip: string } // WaistSit（較正あり）
  sitOff: { dutyPct: number | null; peakPct: number | null; sit: 0 | 1 | null; skip: string } // WaistSit（基準の作り直しなし）
}
export interface Sess { an: PhoneAnalyzer; wsOn: WaistSit; wsOff: WaistSit; recs: SecRec[]; buf: PhoneMeasure[]; i: number; sitEvents: { on: number[]; off: number[] } }
const CTX: SecondContext<PhoneItem> = { quiet: false, active: [], score: () => null, since: () => 1e9, full: () => false }
export function newSess(): Sess {
  const ev = { on: [] as number[], off: [] as number[] }
  return {
    an: new PhoneAnalyzer(),
    wsOn: new WaistSit((t, x) => x.startsWith('waist:sit ') && ev.on.push(t)),
    wsOff: new WaistSit((t, x) => x.startsWith('waist:sit ') && ev.off.push(t), { ...WAIST_SIT, settleTo: 1e9 }),
    recs: [], buf: [], i: 0, sitEvents: ev,
  }
}
// 深いコピー（クラスの形も残す）。崩れの区間を、同じふつうの走りの続きから枝分かれさせるため
export function cloneDeep<T>(x: T, seen = new Map<unknown, unknown>()): T {
  if (x === null || typeof x !== 'object') return x
  if (seen.has(x)) return seen.get(x) as T
  if (Array.isArray(x)) {
    const a: unknown[] = []
    seen.set(x, a)
    for (const v of x) a.push(cloneDeep(v, seen))
    return a as T
  }
  const o = Object.create(Object.getPrototypeOf(x))
  seen.set(x, o)
  for (const k of Object.keys(x as object)) o[k] = cloneDeep((x as Record<string, unknown>)[k], seen)
  return o
}
// 値を1秒ずつ通す（t は 1 から。区間の値 ms は時刻順）
export function feed(s: Sess, ms: PhoneMeasure[], tEnd: number) {
  let j = 0
  const tStart = s.recs.length ? s.recs[s.recs.length - 1].t + 1 : 1
  for (let t = tStart; t <= tEnd; t++) {
    const bucket: PhoneMeasure[] = []
    while (j < ms.length && ms[j].t <= t) {
      if (ms[j].t > t - 1) {
        s.an.feed(ms[j])
        bucket.push(ms[j])
        s.buf.push(ms[j])
      }
      j++
    }
    while (s.buf.length && s.buf[0].t < t - WAIST_SIT.window) s.buf.shift()
    const r = s.an.second(bucket, t, CTX)
    const ls = s.an.lastSecond
    const e = ls?.est ?? null
    const wg = waistGait(s.buf)
    const running = !!e
    const sitOn = s.wsOn.second(t, wg, running, false, null)
    const sitOff = s.wsOff.second(t, wg, running, false, null)
    const v = r?.values ?? {}
    const up = s.an.upShift
    const judged = !!(s.an.ref && !s.an.mount.issue && v.cadence !== undefined && v.cadence <= PHONE_LIMITS.cadence.cue && up !== null && up <= PHONE.upShiftDeg)
    s.recs.push({
      t, e: e ? { contactMs: e.contactMs, cadence: e.cadence, bounceCm: e.bounceCm } : null, sink: ls?.sink?.sinkCm ?? null,
      judged, stopped: !!s.an.mount.issue, upSkip: !!(s.an.ref && up !== null && up > PHONE.upShiftDeg),
      ...(v.contact !== undefined ? { contact: v.contact } : {}), ...(v.bounce !== undefined ? { bounce: v.bounce } : {}),
      wg, sitOn: { dutyPct: sitOn.dutyPct, peakPct: sitOn.peakPct, sit: sitOn.sit, skip: sitOn.skip }, sitOff: { dutyPct: sitOff.dutyPct, peakPct: sitOff.peakPct, sit: sitOff.sit, skip: sitOff.skip },
    })
  }
}

// 較正なしの腰スマホのモード：基準は走り始め（HIP_REF）の1回だけ、上向きの止め・付け方の確認なし。値の出し方は analyzer.ts と同じ
// （ピッチが声の線より下がった秒は接地・上下動を判定しない、直近 formHold 秒が続けて判定できたときだけ、その間のいちばん小さい値）
export function fixedRefValues(recs: SecRec[]): { t: number; contact?: number; bounce?: number; dutyCh?: number; bounceCh?: number }[] {
  const base = recs.filter((r) => r.e && r.t >= HIP_REF.from && r.t <= HIP_REF.to)
  if (!base.length) return []
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const ref = { cadence: mean(base.map((r) => r.e!.cadence)), bounce: mean(base.map((r) => r.e!.bounceCm)), duty: mean(base.map((r) => dutyOf(r.e!))) }
  const firstT = recs.find((r) => r.e && r.t > HIP_REF.to)?.t ?? Infinity
  const out: ReturnType<typeof fixedRefValues> = []
  let form: { t: number; b: number; c: number }[] = []
  for (const r of recs) {
    if (!r.e || r.t < firstT) {
      if (r.e === null) form = []
      out.push({ t: r.t })
      continue
    }
    const cad = ((ref.cadence - r.e.cadence) / ref.cadence) * 100
    const o: (typeof out)[number] = { t: r.t, dutyCh: dutyOf(r.e) / ref.duty - 1, bounceCh: r.e.bounceCm / ref.bounce - 1 }
    if (cad <= PHONE_LIMITS.cadence.cue) form.push({ t: r.t, b: ((r.e.bounceCm - ref.bounce) / ref.bounce) * 100, c: ((dutyOf(r.e) - ref.duty) / ref.duty) * 100 })
    else form = []
    while (form.length && form[0].t <= r.t - PHONE.formHold) form.shift()
    if (form.length >= PHONE.formHold && form.every((x, i) => i === 0 || x.t - form[i - 1].t <= 1)) {
      o.bounce = Math.min(...form.map((x) => x.b))
      o.contact = Math.min(...form.map((x) => x.c))
    }
    out.push(o)
  }
  return out
}

// 1人 × 1つの組み合わせ：扱いの元（印・皮膚・重心）ごとに 15分のふつうの走りを通し、その続きに崩れの区間（groucho1・groucho2 × 扱い）を枝分かれさせる。
// 付け直しは T_REMOUNT 秒で A → B。崩れの区間は B のまま。雑音の種は、ふつうの走り（A・B）と崩れの区間で別
export interface ComboOut {
  normal: Record<'m' | 's' | 'com', Sess>
  forms: Record<'groucho1' | 'groucho2', Record<Treat, Sess>>
}
export function runCombo(p: PersonRun, c: Combo, seed: number): ComboOut {
  const srcA = sourcesOf(p, c.A)
  const srcB = c.remount ? sourcesOf(p, c.B) : srcA
  const sinceB = c.remount ? T_REMOUNT : 0
  const normal = {} as ComboOut['normal']
  for (const b of ['m', 's', 'com'] as const) {
    const s = newSess()
    if (c.remount) {
      feed(s, phoneSeg(srcA.normal[b], c.A, c, 0, T_REMOUNT, seed), T_REMOUNT)
      feed(s, phoneSeg(srcB.normal[b], c.B, c, T_REMOUNT, T_NORMAL, seed + 1000, sinceB), T_NORMAL)
    } else feed(s, phoneSeg(srcA.normal[b], c.A, c, 0, T_NORMAL, seed), T_NORMAL)
    normal[b] = s
  }
  const forms = {} as ComboOut['forms']
  for (const k of ['groucho1', 'groucho2'] as const) {
    forms[k] = {} as Record<Treat, Sess>
    for (const tr of TREATS) {
      const s = cloneDeep(normal[tr.base])
      feed(s, phoneSeg(srcB.forms[k][tr.k], c.B, c, T_NORMAL, T_NORMAL + T_SECTION, seed + 2000 + (k === 'groucho1' ? 0 : 100), sinceB), T_NORMAL + T_SECTION)
      forms[k][tr.k] = s
    }
  }
  return { normal, forms }
}

// 崩れの区間で線を越えたか（(b) の材料）。腰スマホのモードの接地：values.contact が線以上の秒がある。センサーラン：決まりを満たした秒が
// WAIST_SIT.hold − window + 1 秒続いた（waistSit.ts の waist:sit と同じ数え方。区間の中で数える）
export function crossed(s: Sess): { contactOn: boolean; contactOff: boolean; bounceOn: boolean; bounceOff: boolean; sitOn: boolean; sitOff: boolean } {
  const sec = s.recs.filter((r) => r.t > T_NORMAL)
  const fixed = fixedRefValues(s.recs).filter((r) => r.t > T_NORMAL)
  const need = Math.max(1, WAIST_SIT.hold - WAIST_SIT.window + 1)
  const streak = (xs: (0 | 1 | null)[]) => {
    let n = 0
    for (const x of xs) {
      n = x === 1 ? n + 1 : 0
      if (n >= need) return true
    }
    return false
  }
  return {
    contactOn: sec.some((r) => r.contact !== undefined && r.contact >= PHONE_LIMITS.contact.cue),
    contactOff: fixed.some((r) => r.contact !== undefined && r.contact >= PHONE_LIMITS.contact.cue),
    bounceOn: sec.some((r) => r.bounce !== undefined && r.bounce >= PHONE_LIMITS.bounce.cue),
    bounceOff: fixed.some((r) => r.bounce !== undefined && r.bounce >= PHONE_LIMITS.bounce.cue),
    sitOn: streak(sec.map((r) => r.sitOn.sit)),
    sitOff: streak(sec.map((r) => r.sitOff.sit)),
  }
}

