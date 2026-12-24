import { describe, expect, it } from 'vitest'
import { PHRASES } from '../../core/phrases'
import { HIP_REF } from '../../core/params'
import { bodyCadenceCheck, bodyCadenceRef, bodyCheckEvent, heightOk } from './bodyCadence'
import { CADENCE_BODY } from './params'
import { PhoneRun, type PhoneKind, type PhoneWhere } from './session'
import { simulateRun } from './simulate'
import type { GpsFix } from './speed'

// 体格と速さの目安との比べ（bodyCadence.ts。docs/phone-spec.md 機能2）を、式と模擬データで確かめる

describe('体格と速さの目安：式と線', () => {
  it('Malisoux 2023 の式（年齢 40 に固定）で目安を出す', () => {
    // 203.056 ＋ 0.193 × 40 − 44.242 × 1.70 ＋ 3.067 × 9 ＝ 163.17（手で計算した値）
    expect(bodyCadenceRef(170, 9)).toBeCloseTo(163.17, 2)
    expect(CADENCE_BODY.age).toBe(40)
  })

  it('目安より 8% 以上低ければ low、そうでなければ ok', () => {
    const ref = bodyCadenceRef(170, 9)
    const at = (base: number) => bodyCadenceCheck({ heightCm: 170, base, speedMs: 2.5, special: false })
    expect(at(ref * 0.91)).toMatchObject({ result: 'low' })
    expect(at(ref * 0.925)).toMatchObject({ result: 'ok' })
    expect(at(ref)).toMatchObject({ result: 'ok' })
  })

  it('身長がない・範囲の外、トレッドミル、速さが分からない・範囲の外、特別な走りでは見ない', () => {
    const c = (o: Partial<Parameters<typeof bodyCadenceCheck>[0]>) => bodyCadenceCheck({ heightCm: 170, base: 140, speedMs: 2.5, special: false, ...o })
    expect(c({ heightCm: null })).toEqual({ result: 'skip', reason: 'noHeight' })
    expect(c({ heightCm: 100 })).toEqual({ result: 'skip', reason: 'noHeight' })
    expect(c({ speedMs: undefined })).toEqual({ result: 'skip', reason: 'treadmill' })
    expect(c({ speedMs: null })).toEqual({ result: 'skip', reason: 'noSpeed' })
    expect(c({ speedMs: 1.5 })).toEqual({ result: 'skip', reason: 'speed' }) // 時速 5.4km
    expect(c({ speedMs: 4.5 })).toEqual({ result: 'skip', reason: 'speed' }) // 時速 16.2km
    expect(c({ special: true })).toEqual({ result: 'skip', reason: 'kind' })
    expect(heightOk(170)).toBe(true)
    expect(heightOk(Number.NaN)).toBe(false)
  })

  it('記録の出来事には身長も目安のピッチも書かず、差を整数の % だけ書く', () => {
    const low = bodyCadenceCheck({ heightCm: 170, base: 148, speedMs: 2.5, special: false })
    expect(bodyCheckEvent(low)).toBe('cadence:low:-9')
    expect(bodyCheckEvent(bodyCadenceCheck({ heightCm: 170, base: 165, speedMs: 2.5, special: false }))).toBe('cadence:lowcheck:ok:1')
    expect(bodyCheckEvent({ result: 'skip', reason: 'treadmill' })).toBe('cadence:lowcheck:treadmill')
  })
})

// 1秒に1回の位置。v m/s で北へ進む
const gps = (seconds: number, v: number): GpsFix[] =>
  Array.from({ length: seconds }, (_, i) => ({ t: i + 1, lat: 36.38 + ((i + 1) * v) / 111195, lon: 140.25, accuracy: 6, speed: v, altitude: 40, altitudeAccuracy: 8 }))

const real = { noise: 0.5, jitter: 0.02, rollDeg: 4, yawDeg: 6, impact: 20, bounceCm: 8, brakingMs: 0.3, orientation: [90, 0, 0] as [number, number, number] }

// 走り始めの基準ができる（HIP_REF.to）より少し後まで、決まったピッチで走る
function runWith(o: { cadence: number; heightCm: number | null; where?: PhoneWhere; v?: number; kind?: PhoneKind }) {
  const base = 1000
  const where = o.where ?? 'outdoor'
  const run = new PhoneRun({ perfMs: base * 1000, epochMs: 1_760_000_000_000 }, { userAgent: 'test', intervalMs: 16.7 }, where, o.kind)
  run.heightCm = o.heightCm
  const data = simulateRun({ ...real, cadence: o.cadence, seconds: HIP_REF.to + 30, seed: 5 })
  const fixes = where === 'outdoor' ? gps(HIP_REF.to + 30, o.v ?? 2.5) : []
  const said: string[] = []
  let j = 0
  for (const d of data) {
    const t = base + d.t
    while (j < fixes.length && base + fixes[j].t <= t) run.gps({ ...fixes[j], t: base + fixes[j++].t })
    for (const e of run.feed({ ...d, t })) if (e.type === 'speak') said.push(e.text)
  }
  const events = run.log.events.map(([, text]) => text)
  return { run, said, body: said.filter((s) => s === PHRASES.phoneCadenceBody), checks: events.filter((e) => e.startsWith('cadence:low')) }
}

describe('体格と速さの目安：1回の走り', () => {
  // 身長 170cm・時速 9km の目安は 163.2 歩/分。148 は −9%、165 は +1%
  it('外で、基準のピッチが目安より 8% 以上低ければ、基準ができたとき1回だけ言う', () => {
    const r = runWith({ cadence: 148, heightCm: 170 })
    expect(r.run.analyzer.ref!.cadence).toBeCloseTo(148, 0)
    expect(r.body).toHaveLength(1)
    expect(r.checks).toHaveLength(1)
    expect(r.checks[0]).toMatch(/^cadence:low:-\d+$/)
    // 記録には身長を入れない（出来事にも、記録のどの欄にも）
    expect(r.run.log.events.some(([, text]) => text.includes('170'))).toBe(false)
    expect(JSON.stringify(r.run.log)).not.toMatch(/height/i)
    expect(JSON.stringify(r.run.finish().session)).not.toMatch(/height/i)
  })

  it('ふつうのピッチなら言わない（見たことは記録に残す）', () => {
    const r = runWith({ cadence: 165, heightCm: 170 })
    expect(r.body).toHaveLength(0)
    expect(r.checks).toEqual([expect.stringMatching(/^cadence:lowcheck:ok:/)])
  })

  it('トレッドミルでは言わない', () => {
    const r = runWith({ cadence: 148, heightCm: 170, where: 'treadmill' })
    expect(r.body).toHaveLength(0)
    expect(r.checks).toEqual(['cadence:lowcheck:treadmill'])
  })

  it('速さが目安を当てる範囲の外なら言わない', () => {
    const r = runWith({ cadence: 148, heightCm: 170, v: 1.6 }) // 時速 5.8km
    expect(r.body).toHaveLength(0)
    expect(r.checks).toEqual(['cadence:lowcheck:speed'])
  })

  it('身長を入れていなければ言わない', () => {
    const r = runWith({ cadence: 148, heightCm: null })
    expect(r.body).toHaveLength(0)
    expect(r.checks).toEqual(['cadence:lowcheck:noHeight'])
  })

  it('テスト・答えつきの記録などの特別な走りでは言わない', () => {
    const r = runWith({ cadence: 148, heightCm: 170, kind: { kind: 'test' } })
    expect(r.body).toHaveLength(0)
    expect(r.checks).toEqual(['cadence:lowcheck:kind'])
  })
})
