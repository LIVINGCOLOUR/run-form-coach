import { describe, expect, it } from 'vitest'
import { labelPeaks, stanceOf } from './stance'
import { LandingMeter, type Peak } from './landing'
import { L } from './landmarks'
import type { Frame } from '../../core/types'

// 作りものの走り（真横から、右向き。手前＝左の脚）：1周 period 秒。足首は接地中（1周の stance の割合）は床の上を後ろへ一定の速さで動き、
// 浮いている間は前へ戻る。膝は、腰と足首の間の長さから決める（脚がいちばん伸びるのは、接地の始まりと終わり）。
// 奥（右）の脚は farShift 周ずれて同じ動き（0.5 で左右が同じ）。コマの間隔は実機に近く、0.07〜0.14秒をくり返す
const LEG = 160
const HIP = { x: 300, y: 300 }
const GROUND = HIP.y + 0.92 * LEG
interface Opts {
  period?: number
  stance?: number // 手前の脚の接地の割合
  farStance?: number
  farShift?: number
  sec?: number
  swapAt?: number[] // この時刻のまわり 0.1秒、左右の脚の名前が入れ替わる
}
function legAt(ph: number, s: number) {
  const p = ((ph % 1) + 1) % 1
  const reach = 0.35
  const back = 0.35
  if (p < s) return { x: reach - ((reach + back) * p) / s, y: GROUND }
  const u = (p - s) / (1 - s)
  return { x: -back + ((reach + back) * (1 - Math.cos(Math.PI * u))) / 2, y: GROUND - 0.12 * LEG * Math.sin(Math.PI * u) }
}
function frameAt(t: number, o: Opts): Frame {
  const T = o.period ?? 0.72
  const hip = { x: HIP.x, y: HIP.y + 4 * Math.cos(2 * Math.PI * ((2 * t) / T - 0.4)) }
  const f: Frame = Array.from({ length: 33 }, () => ({ x: hip.x, y: hip.y - 200, v: 0.3 }))
  const put = (i: number, p: { x: number; y: number }, v: number) => (f[i] = { x: p.x, y: p.y, v })
  put(L.nose, { x: hip.x + 40, y: hip.y - 280 }, 0.99)
  put(L.leftEar, { x: hip.x + 20, y: hip.y - 284 }, 0.99)
  put(L.rightEar, { x: hip.x + 20, y: hip.y - 284 }, 0.5)
  put(L.leftShoulder, { x: hip.x + 25, y: hip.y - 240 }, 0.99)
  put(L.rightShoulder, { x: hip.x + 25, y: hip.y - 240 }, 0.6)
  put(L.leftHip, hip, 0.99)
  put(L.rightHip, hip, 0.6)
  const swap = (o.swapAt ?? []).some((s) => Math.abs(t - s) < 0.05)
  const legs = [
    { a: legAt(t / T, o.stance ?? 0.4), v: 0.95, left: true },
    { a: legAt(t / T + (o.farShift ?? 0.5), o.farStance ?? o.stance ?? 0.4), v: 0.5, left: false },
  ]
  for (const g of legs) {
    const A = { x: hip.x + g.a.x * LEG, y: g.a.y }
    const dx = A.x - hip.x
    const dy = A.y - hip.y
    const d = Math.min(LEG - 0.5, Math.hypot(dx, dy))
    const h = Math.sqrt(Math.max(0, (LEG / 2) ** 2 - (d / 2) ** 2))
    const n = Math.hypot(dx, dy)
    // 膝は前へ曲がる
    const K = { x: hip.x + dx / 2 + (dy / n) * h, y: hip.y + dy / 2 - (dx / n) * h }
    const left = g.left !== swap
    put(left ? L.leftKnee : L.rightKnee, K, g.v)
    put(left ? L.leftAnkle : L.rightAnkle, A, g.v)
    put(left ? L.leftHeel : L.rightHeel, { x: A.x - 6, y: A.y + 8 }, g.v)
    put(left ? L.leftFoot : L.rightFoot, { x: A.x + 22, y: A.y + 10 }, g.v)
  }
  return f
}
function run(o: Opts) {
  const frames: { t: number; f: Frame }[] = []
  const dts = [0.07, 0.07, 0.06, 0.13, 0.07, 0.08, 0.07, 0.14]
  const lm = new LandingMeter('lead')
  for (let t = 0, k = 0; t < (o.sec ?? 40); t += dts[k++ % dts.length]) {
    const f = frameAt(t, o)
    frames.push({ t, f })
    lm.update(f, t)
  }
  return stanceOf(frames, lm.peaks)
}

describe('接地時間をたくさんの周を重ねて測る（stance.ts）', () => {
  it('毎秒12〜15コマでも、接地の割合と接地時間がおおよそ出て、手前は左', () => {
    const r = run({ stance: 0.4 })!
    expect(r).not.toBeNull()
    expect(r.near).toBe('L')
    expect(r.stride).toBeCloseTo(0.72, 2)
    expect(r.strides).toBeGreaterThan(40)
    // 着地は、直線から離れるところを取るので少し早め（約 0.02 周）
    expect(r.nearLeg.duty).toBeGreaterThan(0.38)
    expect(r.nearLeg.duty).toBeLessThan(0.46)
    expect(r.nearLeg.contact).toBeCloseTo(r.nearLeg.duty * r.stride, 6)
    expect(r.farLeg.duty).toBeGreaterThan(0.38)
    expect(r.farLeg.duty).toBeLessThan(0.46)
  })

  it('接地の割合が変われば、同じ向きに同じくらい変わる', () => {
    const a = run({ stance: 0.35 })!
    const b = run({ stance: 0.45 })!
    expect(b.nearLeg.duty - a.nearLeg.duty).toBeGreaterThan(0.07)
    expect(b.nearLeg.duty - a.nearLeg.duty).toBeLessThan(0.13)
    expect(b.farLeg.duty - a.farLeg.duty).toBeGreaterThan(0.07)
  })

  it('奥の脚だけ接地が長ければ、奥のほうが長く出る（接地時間の左右差）', () => {
    const r = run({ stance: 0.38, farStance: 0.44 })!
    expect(r.farLeg.contact - r.nearLeg.contact).toBeGreaterThan(0.03)
  })

  it('1歩の時間：左右が同じならそろい、奥の脚の着地が遅ければ、手前の脚の1歩が短くなる', () => {
    const s = run({})!
    expect(Math.abs(s.stepNear - s.stepFar) / s.stride).toBeLessThan(0.02)
    const r = run({ farShift: 0.46 })! // 奥の脚の着地が 0.04 周遅い
    expect((r.stepFar - r.stepNear) / r.stride).toBeGreaterThan(0.05)
    expect((r.stepFar - r.stepNear) / r.stride).toBeLessThan(0.11)
  })

  it('左右の名前がときどき入れ替わっても、手前・奥の振り分けと値は変わらない', () => {
    const swapAt = Array.from({ length: 30 }, (_, i) => 1.3 + i * 1.17)
    const a = run({})!
    const b = run({ swapAt })!
    expect(Math.abs(b.nearLeg.duty - a.nearLeg.duty)).toBeLessThan(0.02)
    expect(b.near).toBe('L')
  })

  it('山の名前が一部入れ替わっても、交互の並びと多数決で手前・奥を振り分ける', () => {
    const ps = Array.from({ length: 12 }, (_, i) => ({ t: i * 0.36, side: i % 2 === 0 ? 'L' : 'R' }) as Peak)
    ps[3] = { ...ps[3], side: 'L' } // 取り違え
    const lab = labelPeaks(ps, 'L')
    expect(lab.map((x) => x.near)).toEqual(ps.map((_, i) => i % 2 === 0))
    // 間があいたら並びを切って振り分け直す（あとの並びは奇数番が手前）
    const qs = [...ps.slice(0, 6), ...ps.slice(6).map((p, i) => ({ ...p, t: p.t + 1.0, side: (i % 2 === 0 ? 'R' : 'L') as 'L' | 'R' }))]
    const lab2 = labelPeaks(qs, 'L')
    expect(lab2.slice(6).map((x) => x.near)).toEqual([false, true, false, true, false, true])
  })

  it('周が足りなければ出さない', () => {
    expect(run({ sec: 4 })).toBeNull()
  })
})
