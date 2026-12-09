import { describe, expect, it } from 'vitest'
import { currentPhoneLog, currentSensorWaist, legacyPhonePath, legacySensorPath, MOTION_AXES, webAccSign } from './axes'
import { PHONE_RAW_COLUMNS, PhoneLogRecorder } from './log'
import { toMeasure, type MotionLike } from './sensor'
import { sideSteps } from './side'
import type { PhoneMeasure } from './signal'
import { simulateRunWithSteps } from './simulate'
import { SensorRecorder } from '../sensor/log'
import { WaistPhone } from '../sensor/waist'

// 動きのセンサーの値の決まり（axes.ts）：軸の並び・加速度の符号・記録の印と、前の記録の読み直し

const DEG = 180 / Math.PI
const UA = {
  bluefy: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 Bluefy/3.9.3',
  crios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_6_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/155.0.8059.37 Mobile/15E148 Safari/604.1',
  native: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 RunFormCoachApp/0.1',
  android: 'Mozilla/5.0 (Linux; Android 10; ANE-LX2J) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36',
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
}

// 本当の動き（W3C の向き・端末の x・y・z 軸）から、ブラウザが出す値を作る。iOS のウェブは加速度の符号がそろって逆（WebKit）、角速度は alpha＝x・beta＝y・gamma＝z
const browserEvent = (m: PhoneMeasure, ios: boolean): MotionLike => {
  const s = ios ? -1 : 1
  return {
    accelerationIncludingGravity: { x: m.ax * s, y: m.ay * s, z: m.az * s },
    rotationRate: m.gx === undefined ? null : { alpha: m.gx * DEG, beta: m.gy! * DEG, gamma: m.gz! * DEG },
  }
}
// 前のアプリ（2026-12-07 より前）が記録に書いた値：gx = beta、gy = gamma、gz = alpha（rad/s）、加速度はブラウザの値のまま
const oldRecorded = (e: MotionLike, t: number): PhoneMeasure => {
  const a = e.accelerationIncludingGravity!
  const r = e.rotationRate!
  return { t, ax: a.x!, ay: a.y!, az: a.z!, gx: r.beta! / DEG, gy: r.gamma! / DEG, gz: r.alpha! / DEG }
}
const toRow = (m: PhoneMeasure): (number | null)[] => [m.t, 0, m.ax, m.ay, m.az, m.gx ?? null, m.gy ?? null, m.gz ?? null, 1]
const fromRow = (r: (number | null)[]): PhoneMeasure => ({ t: r[0]!, ax: r[2]!, ay: r[3]!, az: r[4]!, gx: r[5]!, gy: r[6]!, gz: r[7]! })

// 左右の名前が、模擬データの正解（奇数番目の歩が右）と合った割合
function sideHit(ms: PhoneMeasure[], steps: number[]): number {
  const r = sideSteps(ms)
  expect(r).not.toBeNull()
  let hit = 0
  for (const s of r!.steps) {
    const i = steps.findIndex((x, k) => s.t >= x && s.t < steps[k + 1])
    if (s.side === (i % 2 ? 'R' : 'L')) hit++
  }
  return hit / r!.steps.length
}

describe('動きのセンサーの値の決まり（axes.ts）', () => {
  it('加速度の符号：iOS・iPadOS のウェブは −1、Android・Mac は 1', () => {
    expect(webAccSign(UA.bluefy)).toBe(-1)
    expect(webAccSign(UA.crios)).toBe(-1)
    expect(webAccSign(UA.android)).toBe(1)
    expect(webAccSign(UA.ipadDesktop, 5)).toBe(-1) // iPad の Safari は Mac の UA を名のる
    expect(webAccSign(UA.ipadDesktop, 0)).toBe(1) // Mac の Safari
  })

  it('iOS のウェブの値をいまの toMeasure で読むと、左右の名前が正しくなる（符号を直さないと、そっくり逆になる）', () => {
    const { ms, steps } = simulateRunWithSteps({ cadence: 175, seconds: 4, orientation: [90, 0, -90], seed: 3, noise: 0.3, jitter: 0.01, rollDeg: 4, yawDeg: 6, bounceCm: 8, brakingMs: 0.3 })
    const fixed = ms.map((m) => toMeasure(browserEvent(m, true), m.t, webAccSign(UA.bluefy))!)
    expect(sideHit(fixed, steps)).toBe(1)
    const noSign = ms.map((m) => toMeasure(browserEvent(m, true), m.t, 1)!)
    expect(sideHit(noSign, steps)).toBe(0)
    // Android のウェブは符号を直さない
    const android = ms.map((m) => toMeasure(browserEvent(m, false), m.t, webAccSign(UA.android))!)
    expect(sideHit(android, steps)).toBe(1)
  })

  it('前の記録（印なし）は、currentPhoneLog で並びと iOS の符号を直して読み、本当の値と左右の名前に戻る', () => {
    const { ms, steps } = simulateRunWithSteps({ cadence: 170, seconds: 4, orientation: [30, -50, 120], seed: 5, noise: 0.3, jitter: 0.01, rollDeg: 4, yawDeg: 6, bounceCm: 8, brakingMs: 0.3 })
    for (const [ua, ios] of [[UA.bluefy, true], [UA.android, false]] as const) {
      const rows = ms.map((m) => toRow(oldRecorded(browserEvent(m, ios), m.t)))
      const log = { rows, columns: PHONE_RAW_COLUMNS, device: { userAgent: ua } }
      const cur = currentPhoneLog(log)
      expect(cur.motion).toEqual({ axes: MOTION_AXES, accSign: ios ? -1 : 1 })
      expect(cur.motionFrom).toBe(ios ? 'ios-web' : 'web')
      const back = cur.rows.map(fromRow)
      // 本当の値に戻る
      for (let i = 0; i < ms.length; i += 37) {
        expect(back[i].ax).toBeCloseTo(ms[i].ax, 9)
        expect(back[i].gx).toBeCloseTo(ms[i].gx!, 9)
        expect(back[i].gy).toBeCloseTo(ms[i].gy!, 9)
        expect(back[i].gz).toBeCloseTo(ms[i].gz!, 9)
      }
      expect(sideHit(back, steps)).toBe(1)
      // もとの記録は変えない・2回通しても同じ（印があればそのまま）
      expect(log.rows[0]).toEqual(rows[0])
      expect(currentPhoneLog(cur)).toBe(cur)
    }
  })

  it('ネイティブ（RunFormCoachApp）の前の記録と、印のある記録はそのまま', () => {
    const rows = [[1, 0, 0.1, 0.2, 9.8, 0.01, 0.02, 0.03, 1]]
    expect(legacyPhonePath(UA.native)).toBe('native')
    const nat = currentPhoneLog({ rows, columns: PHONE_RAW_COLUMNS, device: { userAgent: UA.native } })
    expect(nat.rows).toEqual(rows)
    expect(nat.motion.accSign).toBe(1)
    const marked = { rows, columns: PHONE_RAW_COLUMNS, device: { userAgent: UA.bluefy }, motion: { axes: MOTION_AXES, accSign: -1 as const } }
    expect(currentPhoneLog(marked)).toBe(marked)
  })

  it('いまの記録には印（motion.axes）が付く', () => {
    const rec = new PhoneLogRecorder({ perfMs: 0, epochMs: 0 }, { userAgent: UA.bluefy, intervalMs: null })
    expect(rec.log.motion).toEqual({ axes: MOTION_AXES, accSign: 1 })
    expect(rec.log.units.motion).toBeTruthy()
    expect(new SensorRecorder([{ place: '胸', name: 'RFC-IMU-2' }]).log.motion).toEqual({ axes: MOTION_AXES, accSign: 1 })
  })

  it('センサーランの腰のスマホ（WaistPhone）も同じ読み方：accSign をかけ、alpha は x 軸まわり', () => {
    let emit: (e: MotionLike) => void = () => {}
    const w = new WaistPhone(() => {}, (cb) => ((emit = cb), () => {}), () => 1, -1)
    expect(w.accSign).toBe(-1)
    emit({ accelerationIncludingGravity: { x: 0.5, y: -9.7, z: 0.3 }, rotationRate: { alpha: 90, beta: 0, gamma: 0 } })
    const raw = w.takeRaw()
    expect(raw[0].slice(1, 4)).toEqual([-0.5, 9.7, -0.3])
    expect(raw[0][4]).toBeCloseTo(Math.PI / 2, 3)
    expect(raw[0][5]).toBe(0)
  })

  it('センサーランの腰のスマホ：前の記録は生の値の並び・符号と1秒ごとの重力の向きの符号を直す。iPhone アプリ（host:ios-app）と印のある記録はそのまま', () => {
    const sensors = {
      waistRawCols: ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'],
      waistRaw: [[1, 0.5, -9.7, 0.3, 0.1, 0.2, 0.3], [2, 0.5, -9.7, 0.3, null, null, null]],
      secCols: ['t', 'waist', 'wgx', 'wgy', 'wgz'],
      sec: [[1, 2.5, 0.05, -0.99, 0.03]],
    }
    expect(legacySensorPath([[0, 'sensor:run on']])).toBe('ios-web')
    const { sensors: s, path } = currentSensorWaist(sensors, [[0, 'sensor:run on']])
    expect(path).toBe('ios-web')
    expect(s.motion).toEqual({ axes: MOTION_AXES, accSign: -1 })
    expect(s.waistRaw![0]).toEqual([1, -0.5, 9.7, -0.3, 0.3, 0.1, 0.2])
    expect(s.waistRaw![1]).toEqual([2, -0.5, 9.7, -0.3, null, null, null])
    expect(s.sec![0]).toEqual([1, 2.5, -0.05, 0.99, -0.03]) // 傾き（waist）は角度なのでそのまま
    expect(sensors.waistRaw[0][1]).toBe(0.5) // もとは変えない
    const nat = currentSensorWaist(sensors, [[0, 'host:ios-app']])
    expect(nat.path).toBe('native')
    expect(nat.sensors.waistRaw).toBe(sensors.waistRaw)
    const marked = { ...sensors, motion: { axes: MOTION_AXES, accSign: -1 as const } }
    expect(currentSensorWaist(marked, []).sensors).toBe(marked)
  })
})
