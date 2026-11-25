import { describe, expect, it } from 'vitest'
import { gaitDriftOf, gaitRefOf, gaitWindowOf, stepSecOf } from './gaitDrift'
import type { GaitStep } from './gait'
import { CAMERA_ITEMS, judged } from './coach'
import { GAIT_DRIFT, LIMITS } from './params'
import { CUE } from '../../core/phrases'
import { PHRASES } from '../../core/phrases'
import type { Sample } from '../../core/types'

// 1歩 sec 秒の歩を、t0 から n 歩（となりの歩は山を分け合う）
const steps = (t0: number, n: number, sec: number, vo = 0.07): GaitStep[] =>
  Array.from({ length: n }, (_, i) => ({ t: t0 + i * sec, sec, vo, hip: 0.95 }))

describe('ピッチ・上下動の、今日の基準からの変化（gaitDrift.ts）', () => {
  it('1歩の長さは平均。山の取り逃がし（2歩ぶんが1歩）は除く', () => {
    const xs = [...Array(20).fill(0.35), 0.7]
    expect(stepSecOf(xs)).toBeCloseTo(0.35, 6)
    // 山の時刻がぶれても、となりの歩で打ち消し合う（0.33 と 0.37 が交互）
    expect(stepSecOf([0.33, 0.37, 0.33, 0.37, 0.33, 0.37])).toBeCloseTo(0.35, 6)
  })

  it('基準と窓：ピッチが 5% 下がり、上下動が 30% 増えた', () => {
    const ref = gaitRefOf(steps(0, GAIT_DRIFT.refSteps, 0.36, 0.07), [1.2, 1.3, 1.25])!
    expect(ref.speed).toBe(1.25)
    expect(60 / ref.sec).toBeCloseTo(166.7, 1)
    const sec = 0.36 / 0.95 // ピッチ 5% 下
    const now = steps(100, 40, sec, 0.091)
    const w = gaitWindowOf(now, now[now.length - 1].t + sec)!
    expect(w.n).toBeGreaterThanOrEqual(GAIT_DRIFT.minSteps)
    const d = gaitDriftOf(ref, w)
    expect(d.drop).toBeCloseTo(5, 1)
    expect(d.rise).toBeCloseTo(30, 1)
  })

  it('歩が足りなければ、窓も基準も作らない', () => {
    expect(gaitRefOf(steps(0, GAIT_DRIFT.refSteps - 1, 0.36))).toBeNull()
    const few = steps(0, GAIT_DRIFT.minSteps - 1, 0.36)
    expect(gaitWindowOf(few, 10)).toBeNull()
    // 窓（GAIT_DRIFT.window 秒）より古い歩は入れない
    expect(gaitWindowOf(steps(0, 100, 0.36), 36 + GAIT_DRIFT.window + 1)).toBeNull()
  })

  it('ピッチは声にする項目（言葉はスマホ版と同じで、あとはメトロノーム）。上下動は記録だけ', () => {
    const pitch = CAMERA_ITEMS.find((x) => x.key === 'pitch')!
    expect(pitch.tone).toBe(true)
    expect(pitch.cue).toBe(PHRASES.phoneCadence)
    expect(CUE.bounce).toBe(PHRASES.phoneBounce)
    expect(LIMITS.pitch.cue).toBe(5)
    expect(GAIT_DRIFT.say).toEqual({ pitch: true, bounce: false })
    expect(CAMERA_ITEMS.find((x) => x.key === 'bounce')!.tone).toBeUndefined()
  })

  it('判定の値：比べた秒の値だけ（速さを変えている途中の秒も、ピッチは見る役が比べない秒を決めている）', () => {
    const s = { t: 0, head: 0, trunk: 0, body: 0, hipDrop: 0, score: 100, quiet: false } as Sample
    expect(judged(s, 'pitch')).toBe(-Infinity)
    expect(judged({ ...s, pitch: 6, paused: true }, 'pitch')).toBe(6)
    expect(judged({ ...s, bounce: 12 }, 'bounce')).toBe(12)
  })
})
