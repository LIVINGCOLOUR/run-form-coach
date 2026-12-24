import { describe, expect, it } from 'vitest'
import { asymPct, sideMeans, sideSplit, sideSteps, sideTendency, type SideSecond, type SideStep } from './side'
import { SIDE_RESULT } from './params'
import { G, contactRatioFor, simulateRun, simulateRunWithSteps, type RunSpec } from './simulate'
import type { PhoneMeasure, Vec3 } from './signal'
import { PhoneRun } from './session'

// 左右の差（side.ts。記録だけ）を、左右の差を入れた模擬データで確かめる。
// 模擬データ（simulate.ts）では、i が奇数の歩を右とする（骨盤のねじれの角速度が、その歩の間ずっと上から見て左回り。研究データの仮想のスマホと同じ向き）。
// stepAsym・contactAsym は、右を 1 + 値 ÷ 2 倍・左を 1 − 値 ÷ 2 倍にする
// 模擬データは測り方と同じ仮定で作っているので、ここで分かるのは計算が正しいかまで。実際の腰でどこまで当てになるかは sim/phone-side.sim.ts
// 1つの窓（4秒）では左右それぞれ4〜5歩しかないので、Mac で記録をまとめるときと同じく、1分の走りを4秒ずつに切って、全部の接地をまとめてから比べる。
// 着地の衝撃の鋭い山（impact）を入れると、毎秒60回の測り方では歩ごとに違う形で拾われ、左右の差がなくても1分の左右差の指数が
// 1歩の時間で ±0.7%・有効接地時間で ±1.4%（乱数を12通り変えた標準偏差）ほどぶれた。かたよりはなかった（平均 −0.1%・+0.1%）。
// 計算が正しいかは衝撃の山なし（ぶれ ±0.1%・±0.3%）で確かめ、衝撃の山ありは、ぶれの大きさで確かめる

const ORIENTATIONS: Vec3[] = [
  [0, 0, 0],
  [90, 0, -90],
  [30, -50, 120],
  [180, 20, -60],
]
const REAL = { noise: 0.3, jitter: 0.01, rollDeg: 4, yawDeg: 6, impact: 20, bounceCm: 8, brakingMs: 0.3 } satisfies Partial<RunSpec>
const CLEAN = { ...REAL, impact: 0 } satisfies Partial<RunSpec> // 着地の衝撃の山なし

// 4秒ずつの窓（重ねない）の接地を全部まとめた、左右ごとの平均
function pooled(ms: PhoneMeasure[]) {
  const all: SideStep[] = []
  let windows = 0
  for (let t0 = ms[0].t; t0 + 4 <= ms[ms.length - 1].t; t0 += 4) {
    const r = sideSteps(ms.filter((m) => m.t >= t0 && m.t < t0 + 4))
    if (!r) continue
    windows++
    all.push(...r.steps)
  }
  return { e: sideMeans(all, 1)!, windows }
}

// 模擬データの有効接地時間の正解（上下の力が半分の正弦波 A sin(πτ/tc)、A ＝ πgT ÷ 2tc。A sin が g を上回る時間）
const effTrue = (T: number, tc: number) => tc * (1 - (2 / Math.PI) * Math.asin((2 * tc) / (Math.PI * T)))

describe('左右の差（side.ts、記録だけ）', () => {
  it('付け方によらず、左右を交互に見分け、どちらが右かも当てる', () => {
    let seed = 1
    for (const o of ORIENTATIONS)
      for (const cadence of [160, 175, 190]) {
        const { ms, steps } = simulateRunWithSteps({ ...REAL, cadence, seconds: 4, orientation: o, seed: seed++ })
        const r = sideSteps(ms)
        expect(r).not.toBeNull()
        expect(r!.agree).toBe(1)
        // 接地の真ん中の時刻から、模擬データの何番目の歩かを出し、奇数番目が右になっているか
        for (const s of r!.steps) {
          const i = steps.findIndex((x, k) => s.t >= x && s.t < steps[k + 1])
          expect(s.side).toBe(i % 2 ? 'R' : 'L')
        }
        // 1つの窓でも左右の平均が出る
        expect(sideSplit(ms)).not.toBeNull()
      }
  })

  it('左右の差がなければ、左右差の指数は 0 に近い', () => {
    const clean = pooled(simulateRun({ ...CLEAN, cadence: 172, seconds: 60, orientation: [90, 0, -90], seed: 5 }))
    expect(clean.windows).toBeGreaterThanOrEqual(12)
    expect(Math.abs(asymPct(clean.e.stepL, clean.e.stepR)!)).toBeLessThan(0.4)
    expect(Math.abs(asymPct(clean.e.effL, clean.e.effR)!)).toBeLessThan(0.8)
    expect(Math.abs(asymPct(clean.e.peakL, clean.e.peakR)!)).toBeLessThan(1)
    // 衝撃の山ありは、ぶれ（標準偏差 0.7%・1.4%）の3倍まで
    const { e } = pooled(simulateRun({ ...REAL, cadence: 172, seconds: 60, orientation: [90, 0, -90], seed: 5 }))
    expect(Math.abs(asymPct(e.stepL, e.stepR)!)).toBeLessThan(2.2)
    expect(Math.abs(asymPct(e.effL, e.effR)!)).toBeLessThan(4.3)
  })

  it('1歩の時間の左右差を入れると、その向きと大きさで出る', () => {
    const cadence = 172
    const ratio = contactRatioFor(cadence, 8)
    for (const a of [0.02, 0.04, 0.08]) {
      const { e } = pooled(simulateRun({ ...CLEAN, cadence, seconds: 60, orientation: [30, -50, 120], seed: 7, stepAsym: a }))
      // 右の歩は T(1 + a/2)・左は T(1 − a/2)。接地の長さも1歩の時間に比例するので、接地の真ん中から次の真ん中までの差は (1 − 接地の割合) 倍に縮む
      const want = -a * (1 - ratio) * 100
      expect(Math.abs(asymPct(e.stepL, e.stepR)! - want)).toBeLessThan(0.5)
    }
  })

  it('接地の長さの左右差を入れると、有効接地時間の左右差に出る', () => {
    const cadence = 172
    const T = 60 / cadence
    const ratio = contactRatioFor(cadence, 8)
    for (const a of [0.04, 0.08]) {
      const { e } = pooled(simulateRun({ ...CLEAN, cadence, seconds: 60, orientation: [180, 20, -60], seed: 9, contactAsym: a }))
      const want = asymPct(effTrue(T, ratio * T * (1 - a / 2)), effTrue(T, ratio * T * (1 + a / 2)))!
      expect(want).toBeLessThan(0)
      expect(Math.abs(asymPct(e.effL, e.effR)! - want)).toBeLessThan(1)
    }
  })

  it('ジャイロがない端末・走っていないときは出さない', () => {
    const ms = simulateRun({ ...REAL, cadence: 172, seconds: 4, seed: 11 }).map(({ t, ax, ay, az }) => ({ t, ax, ay, az }))
    expect(sideSplit(ms)).toBeNull()
    const still = Array.from({ length: 240 }, (_, i) => ({ t: i / 60, ax: 0, ay: G, az: 0, gx: 0, gy: 0, gz: 0 }))
    expect(sideSplit(still)).toBeNull()
  })

  it('骨盤のひねりの向きが逆の人では、左右の名前が入れ替わる（差の大きさは同じ）', () => {
    // 見分けは「右の接地の真ん中から次の接地の真ん中までは上から見て左回り」という向きだけに頼っている。そうでない人がいれば、その人では左右が逆になる（sim/result-phone-side.md）
    const a = 0.04
    const fwd = pooled(simulateRun({ ...CLEAN, cadence: 172, seconds: 60, seed: 15, stepAsym: a })).e
    const rev = pooled(simulateRun({ ...CLEAN, cadence: 172, seconds: 60, seed: 15, stepAsym: a, yawDeg: -6 })).e
    expect(asymPct(fwd.stepL, fwd.stepR)!).toBeLessThan(0)
    expect(asymPct(rev.stepL, rev.stepR)!).toBeGreaterThan(0)
    expect(Math.abs(asymPct(fwd.stepL, fwd.stepR)! + asymPct(rev.stepL, rev.stepR)!)).toBeLessThan(0.3)
  })

  it('走りの記録の1秒ごとの値に入る（声・判定には使わない）', { timeout: 60000 }, () => {
    const r = new PhoneRun({ perfMs: 0, epochMs: 1_760_000_000_000 }, { userAgent: 'test', intervalMs: 16.7 }, 'treadmill')
    for (const m of simulateRun({ ...REAL, cadence: 172, seconds: 40, orientation: [90, 0, -90], seed: 17, stepAsym: 0.04 })) r.feed(m)
    const { log } = r.finish()
    const col = (k: string) => log.secondColumns.indexOf(k)
    const ok = log.seconds.filter((row) => typeof row[col('sideOk')] === 'number')
    expect(ok.length).toBeGreaterThan(log.seconds.length / 2)
    for (const k of ['stepL', 'stepR', 'effL', 'effR', 'peakL', 'peakR']) expect(ok.every((row) => typeof row[col(k)] === 'number')).toBe(true)
    // 右の1歩が長い走り：1秒ごとの値をまとめると、右の1歩の時間が長く出る
    const m = (k: string) => ok.reduce((a, row) => a + (row[col(k)] as number), 0) / ok.length
    expect(m('stepR')).toBeGreaterThan(m('stepL'))
  })
})

// 走ったあとの左右の接地の傾き（sideTendency。結果の画面に向きだけを出す）。数字は params.ts の SIDE_RESULT
// mins 分ぶんの1秒ごとの値を作る。pct(分) がその分の左右差の指数のおよその値（右を 100ms として、左を 100 × (1 + pct ÷ 100) に近い値にする）
function secsOf(pcts: number[], o: { agree?: number; every?: number } = {}): SideSecond[] {
  const out: SideSecond[] = []
  pcts.forEach((p, k) => {
    for (let i = 0; i < 60; i += o.every ?? 1) {
      // 左右差の指数 p ＝ (左 − 右) ÷ 平均 × 100 になる左右
      const l = (100 * (200 + p)) / (200 - p)
      out.push({ t: k * 60 + i, agree: o.agree ?? 1, effL: l, effR: 100 })
    }
  })
  return out
}

describe('走ったあとの左右の接地の傾き（sideTendency）', () => {
  it('どの分も左が長ければ、左', () => {
    const r = sideTendency(secsOf([14, 16, 12, 18, 15, 13]))
    expect(r?.side).toBe('L')
    expect(r?.windows).toBe(6)
    expect(r?.share).toBe(1)
    expect(r?.medianPct).toBeCloseTo(14.5, 5)
  })

  it('どの分も右が長ければ、右', () => {
    expect(sideTendency(secsOf([-14, -16, -12, -18, -15]))?.side).toBe('R')
  })

  it('走りの中で向きが入れかわれば、向きを言わない（真ん中が線を越えていても）', () => {
    // 6分のうち2分が右：同じ向きは 4/6 ＝ 67% で、SIDE_RESULT.minShare（80%）に届かない。真ん中は +14%
    const r = sideTendency(secsOf([14, 16, -12, 18, -15, 13]))
    expect(r).not.toBeNull()
    expect(r!.medianPct).toBeGreaterThan(SIDE_RESULT.minPct)
    expect(r!.share).toBeCloseTo(4 / 6, 5)
    expect(r!.side).toBeNull()
  })

  it('使える分が足りなければ出さない（短い走り・値がそろわない分・見分けがあやしい秒）', () => {
    expect(sideTendency(secsOf([14, 16, 12, 18]))).toBeNull()
    // 6分あっても、1分の中の値が SIDE_RESULT.minSec 秒より少ない分は使わない
    expect(sideTendency(secsOf([14, 16, 12, 18, 15, 13], { every: 3 }))).toBeNull()
    // 左右の見分けが SIDE.minAgree より低い秒は使わない
    expect(sideTendency(secsOf([14, 16, 12, 18, 15, 13], { agree: 0.7 }))).toBeNull()
    expect(sideTendency([])).toBeNull()
  })

  it('向きはそろっていても、左右差が小さければ向きを言わない', () => {
    const r = sideTendency(secsOf([6, 7, 5, 8, 6, 7]))
    expect(r).not.toBeNull()
    expect(r!.share).toBe(1)
    expect(r!.side).toBeNull()
  })

  it('走りの結果（PhoneSession）に入る', { timeout: 60000 }, () => {
    // 模擬データで6分走ると時間がかかるので、分ける長さを8秒に縮めて通す（あとで戻す）
    const keep = { ...SIDE_RESULT }
    Object.assign(SIDE_RESULT, { window: 8, minSec: 4 })
    try {
      const r = new PhoneRun({ perfMs: 0, epochMs: 1_760_000_000_000 }, { userAgent: 'test', intervalMs: 16.7 }, 'treadmill')
      // contactAsym 正：右の接地が長い
      for (const m of simulateRun({ ...CLEAN, cadence: 172, seconds: 72, seed: 19, contactAsym: 0.3 })) r.feed(m)
      const s = r.finish().session!
      expect(s.side).toBeTruthy()
      expect(s.side!.windows).toBeGreaterThanOrEqual(SIDE_RESULT.minWindows)
      expect(s.side!.side).toBe('R')
    } finally {
      Object.assign(SIDE_RESULT, keep)
    }
  })
})
