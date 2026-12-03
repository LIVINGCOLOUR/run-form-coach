import { afterEach, describe, expect, it, vi } from 'vitest'
import { MotionGate, windowStats } from './gate'
import { HEAD, NO_CHEST, POSE, RUN_GATE, SENSOR_NOTICE, SENSOR_RUN_SAY, SENSOR_STALL, SLOTS, STILL } from './params'
import type { Packet, Vec3 } from './parse'
import { sensors } from './ble'
import { SensorRunner } from './runner'
import { expectedChest } from './expect'
import type { ContactCoach } from './contactCoach'
import { WaistPhone, WAIST_RAW_COLUMNS, type WaistRawLog } from './waist'
import type { MotionLike } from '../phone/sensor'
import { SENSOR_LOG_PATHS, sensorRunCounts } from './runLog'
import { noticeText } from './notice'
import { PHRASES } from '../../core/phrases'
import type { RunLog } from '../../core/types'

// カメラなしで使うとき（センサーラン・腰スマホといっしょ）の、走っているか・立っているかの見分けと、それを使って SensorSession を動かす役

const HZ = 100
// 1件ぶんの値。kind：立つ（ほぼ揺れない）・歩く（0.25g の揺れ）・走る（1g の揺れ。浮いている間と着地）
// slouch：いつもの楽な立ち方（胸が前へ 15°。止まっている）
// runOpen：前へ傾かずに走る（頭：顎を引いた b のまま走る）
// down：走りの揺れのまま、前へ 55° 傾く（頭：かがんで下を向いた）
type Kind = 'stand' | 'slouch' | 'walk' | 'run' | 'hunch' | 'runOpen' | 'down'
const SLOUCH = 15
function imu(kind: Kind, t: number, k: number): { a: Vec3; g: Vec3 } {
  const jitter = ((k * 7919) % 13) / 13 - 0.5 // 決まった小さな揺れ（乱数を使わない）
  if (kind === 'stand') return { a: [0.002 * jitter, 0, 1 + 0.004 * jitter], g: [2 * jitter, 1, 1] }
  if (kind === 'slouch') {
    const r = (SLOUCH * Math.PI) / 180
    return { a: [Math.sin(r) + 0.002 * jitter, 0, Math.cos(r) + 0.004 * jitter], g: [2 * jitter, 1, 1] }
  }
  if (kind === 'hunch') return { a: [Math.sin((30 * Math.PI) / 180) * (1 + Math.sin(2 * Math.PI * 2.8 * t)), 0, Math.cos((30 * Math.PI) / 180) * (1 + Math.sin(2 * Math.PI * 2.8 * t))], g: [120 * Math.sin(2 * Math.PI * 2.8 * t), 30, 10] }
  if (kind === 'down') return { a: [Math.sin((55 * Math.PI) / 180) * (1 + Math.sin(2 * Math.PI * 2.8 * t)), 0, Math.cos((55 * Math.PI) / 180) * (1 + Math.sin(2 * Math.PI * 2.8 * t))], g: [120 * Math.sin(2 * Math.PI * 2.8 * t), 30, 10] }
  const amp = kind === 'walk' ? 0.25 : 1.0
  const f = kind === 'walk' ? 1.9 : 2.8
  const m = 1 + amp * Math.sin(2 * Math.PI * f * t)
  // 走る：前へ約12°傾いた向き（胸の走る前傾）
  const lean = kind === 'run' ? (12 * Math.PI) / 180 : 0 // runOpen・walk は 0
  return { a: [Math.sin(lean) * m, 0, Math.cos(lean) * m], g: [120 * Math.sin(2 * Math.PI * f * t), 30, 10] }
}

function feedGate(g: MotionGate, place: string, kind: Kind, from: number, sec: number, onTick?: (t: number) => void) {
  const n = Math.round(sec * HZ)
  for (let k = 0; k < n; k++) {
    const t = from + k / HZ
    const v = imu(kind, t, k)
    g.sample(place, t, v.a, v.g)
    if (k % 10 === 0) onTick?.(t)
  }
  return from + sec
}

describe('走っているか・立っているかの見分け（gate.ts の MotionGate）', () => {
  it('窓のばらつき：揺れのない値は 0、1g の正弦の揺れは約 0.71', () => {
    expect(windowStats([]).n).toBe(0)
    const xs = Array.from({ length: 300 }, (_, k) => ({ t: k / 100, a: 1 + Math.sin(2 * Math.PI * 2.8 * (k / 100)), g: k % 10 }))
    expect(windowStats(xs).accStd).toBeGreaterThan(0.68)
    expect(windowStats(xs).accStd).toBeLessThan(0.74)
    expect(windowStats(xs).gyroMed).toBe(5) // 300件の真ん中（上側）
  })

  it('胸：立つ → 走る（3秒で走り出し）→ 信号で止まる（4秒で止まった）→ 歩くでは走らない', () => {
    const g = new MotionGate()
    const runs: [number, boolean][] = []
    const tick = (t: number) => runs.push([t, g.update(t)])
    let t = feedGate(g, '胸', 'stand', 0, 5, tick)
    expect(g.running).toBe(false)
    expect(g.still(t)).toBe(true)
    const runFrom = t
    t = feedGate(g, '胸', 'run', t, 20, tick)
    expect(g.running).toBe(true)
    expect(g.still(t)).toBe(false)
    const on = runs.find(([, r]) => r)![0] - runFrom
    // 窓が埋まるまで + 続けて startSec
    expect(on).toBeGreaterThanOrEqual(RUN_GATE.startSec)
    expect(on).toBeLessThan(RUN_GATE.startSec + RUN_GATE.win + 1)
    // 2秒だけ止まる（走りを続けている扱い）
    t = feedGate(g, '胸', 'stand', t, 2, tick)
    expect(g.running).toBe(true)
    t = feedGate(g, '胸', 'run', t, 5, tick)
    // 信号待ち 30秒：止まる
    const stopFrom = t
    runs.length = 0
    t = feedGate(g, '胸', 'stand', t, 30, tick)
    expect(g.running).toBe(false)
    const off = runs.find(([, r]) => !r)![0] - stopFrom
    expect(off).toBeGreaterThanOrEqual(RUN_GATE.stopSec)
    expect(off).toBeLessThan(RUN_GATE.stopSec + RUN_GATE.win + 1)
    // 歩く（給水所の前後など）：走っているとはみない
    runs.length = 0
    feedGate(g, '胸', 'walk', t, 60, tick)
    expect(runs.some(([, r]) => r)).toBe(false)
  })

  it('胸がなければ頭、頭もなければ足首で見る。値が来なければ走っていない', () => {
    const g = new MotionGate()
    expect(g.vote(1)).toBe(null)
    feedGate(g, '頭', 'run', 0, 4)
    expect(g.vote(4)).toBe(true)
    expect(g.last.place).toBe('頭')
    const a = new MotionGate()
    feedGate(a, '左足首', 'walk', 0, 4)
    expect(a.vote(4)).toBe(false)
    expect(a.last.place).toBe('左足首')
    // 胸があれば、胸で決める（頭が揺れていても）
    const b = new MotionGate()
    feedGate(b, '頭', 'run', 0, 4)
    feedGate(b, '胸', 'walk', 0, 4)
    expect(b.vote(4)).toBe(false)
    expect(b.last.place).toBe('胸')
  })

  it('立っている：胸と頭（来ているもの）がどちらも3秒じっとしていれば。頭を動かしていたら、まだ', () => {
    const g = new MotionGate()
    expect(g.still(3)).toBe(null)
    feedGate(g, '胸', 'stand', 0, 2)
    expect(g.still(2)).toBe(false) // まだ3秒たまっていない
    feedGate(g, '胸', 'stand', 2, 2)
    expect(g.still(4)).toBe(true)
    // 頭が届き始めて、揺れている
    feedGate(g, '頭', 'walk', 1, 3)
    expect(g.still(4)).toBe(false)
    feedGate(g, '胸', 'stand', 4, STILL.sec)
    feedGate(g, '頭', 'stand', 4, STILL.sec)
    expect(g.still(4 + STILL.sec)).toBe(true)
  })
})

// センサーの受け口（ble.ts の sensors）に、つながったことにして値を流す（Bluetooth なしで SensorRunner を動かす）
type Hub = { nodes: { status: string }[]; listeners: Set<(node: number, t: number, p: Packet) => void>; refresh: () => void }
const hub = sensors as unknown as Hub
const node = (place: string) => SLOTS.findIndex((s) => s.place === place)
const connect = (places: string[]) => {
  for (const p of places) hub.nodes[node(p)].status = 'connected'
  hub.refresh()
}
let seq = 0
function send(place: string, kind: Kind, from: number, sec: number, runner: SensorRunner) {
  const n = Math.round(sec * HZ)
  for (let k = 0; k < n; k += 10) {
    const t = from + k / HZ
    const samples = Array.from({ length: 10 }, (_, j) => {
      const v = imu(kind, t + j / HZ, k + j)
      return { seq: seq++ & 0xffff, t: Math.round((t + j / HZ) * 1000), g: v.g, a: v.a, raw: new Uint8Array(12) }
    })
    for (const fn of hub.listeners) fn(node(place), t + 0.09, { seq: samples[0].seq, range: 16, n: 10, samples })
    runner.tick(t + 0.09)
  }
  return from + sec
}

// cond が true になるまで（max 秒まで）0.1秒ずつ流す。2つの立ち方の段階が変わったところで、次の姿勢に変えるため
function sendUntil(place: string, kind: Kind, from: number, runner: SensorRunner, cond: () => boolean, max = 20) {
  let t = from
  while (!cond() && t - from < max) t = send(place, kind, t, 0.1, runner)
  return t
}

describe('センサーだけで動かす（runner.ts の SensorRunner。センサーラン・腰スマホといっしょ）', () => {
  afterEach(() => {
    for (const n of hub.nodes) if (n.status === 'connected') n.status = 'idle'
    hub.refresh()
  })

  it('2つの立ち方の案内 → じっとした3秒ずつで測る → 走り出す → 猫背で知らせる → 信号で止まる', () => {
    connect(['胸'])
    const events: [number, string][] = []
    const said: string[] = []
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), say: (x) => said.push(x) })
    let t = performance.now() / 1000
    expect(r.phase).toBe('stand')
    // ポーチに入れる間（揺れる）。SENSOR_RUN_SAY.pouch 秒は何も言わない
    t = send('胸', 'walk', t, 3, r)
    expect(said).toEqual([])
    // ポーチに入れ終えてじっとしていても、pouch 秒までは測らない（ここで a を測ってしまっていた。2026-11-06）
    t = send('胸', 'slouch', t, SENSOR_RUN_SAY.pouch - 3.5, r)
    expect(said).toEqual([])
    expect(r.stage).toBe('a')
    // pouch 秒を過ぎたら、付けているのにつながっていない場所（ここでは胸のほか全部）を1つずつ言ってから、「いつもの楽な立ち方」を言う
    t = send('胸', 'slouch', t, 1, r)
    const missing = SLOTS.filter((x) => x.name && x.place !== '胸').map((x) => noticeText(x.place, 'missing'))
    expect(said.slice(0, missing.length)).toEqual(missing)
    expect(said[missing.length]).toBe(PHRASES.poseHabit)
    expect(r.stoodAt).toBe(null)
    // a：いつもの楽な立ち方（猫背）。3秒じっとしたら、b の案内に進む
    t = sendUntil('胸', 'slouch', t, r, () => r.stage === 'b')
    expect(r.stage).toBe('b')
    expect(said).toContain(PHRASES.poseOpen)
    expect(r.stoodAt).toBe(null)
    // b：胸を開いた立ち方。案内のあと、もう一度3秒じっとしたら決める
    t = send('胸', 'stand', t, 4, r)
    expect(r.stoodAt).not.toBe(null)
    expect(r.poseResult!.parts.find((p) => p.key === 'chest')).toMatchObject({ mode: 'pose' })
    // 窓のふちに、ポケットに入れる間の値が少し入ることがある（じっとしたかは gate.ts の窓で見ている）
    expect(Math.abs(r.poseResult!.parts.find((p) => p.key === 'chest')!.deg! - SLOUCH)).toBeLessThan(1.5)
    expect(events.some((e) => e[1] === 'sensor:autoStand')).toBe(true)
    expect(events.some((e) => e[1] === 'sensor:stand')).toBe(true)
    expect(events.some((e) => e[1].startsWith('sensor:pose 胸 pose '))).toBe(true)
    expect(said).toContain(PHRASES.poseDone)
    expect(r.phase).toBe('ready')
    // 走る：走る前傾を覚える（10秒たってから30秒）まで、知らせない
    t = send('胸', 'run', t, 50, r)
    expect(r.phase).toBe('run')
    expect(events.some((e) => e[1].startsWith('sensor:run on 胸'))).toBe(true)
    expect(events.some((e) => e[1].startsWith('sensor:runLean'))).toBe(true)
    expect(r.runSec).toBeGreaterThan(40)
    // 猫背（前へ 30°）
    t = send('胸', 'hunch', t, 5, r)
    // 信号待ち：止まる。止まっている間は立った姿勢を覚え直さない
    const stood = r.stoodAt
    t = send('胸', 'stand', t, 20, r)
    expect(r.phase).toBe('stop')
    expect(r.stoodAt).toBe(stood)
    expect(events.some((e) => e[1].startsWith('sensor:run off'))).toBe(true)
    // 走り出したあとは、待つ案内を言わない
    const n = said.length
    send('胸', 'stand', t, 40, r)
    expect(said.length).toBe(n)
    const log = r.finish()!
    expect(log.stand).toBeDefined()
    expect(log.runLean).toBeDefined()
    // 2つの立ち方の記録：向き・角度・見方。差し引いた分（その速さで正しい胸の前傾）
    expect(log.pose).toMatchObject({ mode: 'pose', tries: 1 })
    expect(Math.abs(log.pose!.deg! - SLOUCH)).toBeLessThan(1.5)
    expect(log.pose!.a).toHaveLength(3)
    expect(log.pose!.b).toHaveLength(3)
    expect(log.runLean!.offset).toBeDefined()
    expect(log.secCols).toContain('chestIdx')
    // 1秒ごとのまとめに、走っていたか（センサーで決めたもの）が入る
    const iRun = log.secCols!.indexOf('run')
    expect(log.sec!.some((row) => row[iRun] === 1)).toBe(true)
    expect(log.sec!.some((row) => row[iRun] === 0)).toBe(true)
    // 知らせた回数は、その場で数える（まとめに残す）
    expect(r.session.counts.cues.chest).toBeGreaterThan(0)
    expect(r.session.counts.cues.head).toBe(0)
    expect(r.session.counts.capped.chest).toBe(0)
    // 位置情報を渡していないので、受け取らない（GPS の欄は null）
    expect(r.gpsStatus).toBe(null)
    expect(log.sec!.every((row) => row[log.secCols!.indexOf('gpsV')] === null)).toBe(true)
    return new Promise<void>((done) =>
      setTimeout(() => {
        // 振動の結果（つながっていないので震えない）が返ってから、知らせた記録が入る
        expect(log.cues.length).toBeGreaterThan(0)
        expect(log.cues.length).toBe(r.session.counts.cues.chest)
        done()
      }, 0),
    )
  })

  it('センサーラン：位置情報の速さと高さを1秒ごとのまとめに残し、様子の変わり目を events に残す。走り終わったら止める', () => {
    connect(['胸'])
    let onFix: ((f: { t: number; speed: number | null; accuracy: number; altitude: number | null; altitudeAccuracy: number | null }) => void) | null = null
    let onStatus: ((s: 'none' | 'on' | 'denied' | 'error', code?: number) => void) | null = null
    let stopped = false
    const events: string[] = []
    const got: number[] = []
    const r = new SensorRunner({
      onEvent: (_t, text) => events.push(text),
      say: () => {},
      gps: (fix, status) => {
        onFix = fix
        onStatus = status
        return () => (stopped = true)
      },
      onGps: (f) => got.push(f.t),
    })
    let t = performance.now() / 1000
    onStatus!('on')
    onFix!({ t, speed: 3, accuracy: 10, altitude: 50, altitudeAccuracy: 5 })
    t = send('胸', 'stand', t, 2, r)
    expect(r.gpsStatus).toBe('on')
    expect(events).toContain('gps: on')
    expect(got).toHaveLength(1)
    const log = r.current()!
    const col = (name: string) => log.secCols!.indexOf(name)
    expect(log.sec!.some((row) => row[col('gpsV')] === 10.8 && row[col('gpsAcc')] === 10 && row[col('alt')] === 50 && row[col('altAcc')] === 5)).toBe(true)
    // 位置が来なくなって10秒より経てば null
    t = send('胸', 'stand', t, 12, r)
    expect(log.sec![log.sec!.length - 1][col('gpsV')]).toBe(null)
    // 様子は変わったときだけ残す
    onStatus!('error', 3)
    onStatus!('error', 3)
    expect(events.filter((e) => e.startsWith('gps:'))).toEqual(['gps: on', 'gps: error 3'])
    r.finish()
    expect(stopped).toBe(true)
  })

  it('位置情報のないブラウザでは gps: none と残す。カメラ版（running を渡す）では受け取らない', () => {
    connect(['胸'])
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text), say: () => {}, gps: true })
    expect(events).toContain('gps: none')
    expect(r.gpsStatus).toBe('none')
    r.finish()
    const cam = new SensorRunner({ onEvent: (_t, text) => events.push(text), running: () => false, gps: true })
    expect(cam.gpsStatus).toBe(null)
    cam.finish()
  })

  // トレッドミル：位置情報は動かない（速さ 0）か、取れない。走り出しはセンサーの揺れだけで決まり、最初の1回だけ「始めます」と言う
  it('トレッドミル（GPS が動かない・取れない）でも、センサーの揺れだけで走り出しが分かり、最初の1回だけ声で知らせる', () => {
    // 2026-11-06 の付け方（頭・胸・左右の足首）。値はすべて同じ時刻に流す
    const places = ['頭', '胸', '左足首', '右足首']
    const sendAll = (kind: Kind, from: number, sec: number, r: SensorRunner) => {
      let t = from
      while (t < from + sec - 1e-9) {
        for (const p of places) {
          const samples = Array.from({ length: 10 }, (_, j) => {
            const v = imu(kind, t + j / HZ, Math.round((t - from) * HZ) + j)
            return { seq: seq++ & 0xffff, t: Math.round((t + j / HZ) * 1000), g: v.g, a: v.a, raw: new Uint8Array(12) }
          })
          for (const fn of hub.listeners) fn(node(p), t + 0.09, { seq: samples[0].seq, range: 16, n: 10, samples })
        }
        r.tick(t + 0.09)
        t += 0.1
      }
      return from + sec
    }
    for (const gps of ['still', 'none'] as const) {
      connect(places)
      const events: string[] = []
      const said: string[] = []
      let fix: ((f: { t: number; speed: number | null; accuracy: number; altitude: number | null; altitudeAccuracy: number | null }) => void) | undefined
      const r = new SensorRunner({
        onEvent: (_t, text) => events.push(text),
        say: (x) => said.push(x),
        // still：位置は届くが、トレッドミルの上なので速さは 0。none：位置情報が使えない
        gps: (f, st) => {
          if (gps === 'none') st('none')
          else {
            fix = f
            st('on')
          }
          return () => {}
        },
      })
      let t = performance.now() / 1000
      // 立つ・ベルトの上で歩く間は、まだ始まらない
      t = sendAll('stand', t, 5, r)
      t = sendAll('walk', t, 10, r)
      expect(said).not.toContain(PHRASES.start)
      expect(r.phase).not.toBe('run')
      // 走る（GPS の速さは 0 のまま）
      fix?.({ t, speed: 0, accuracy: 10, altitude: 30, altitudeAccuracy: 5 })
      expect(r.gpsStatus).toBe(gps === 'none' ? 'none' : 'on')
      t = sendAll('run', t, 10, r)
      expect(r.phase).toBe('run')
      expect(said.filter((x) => x === PHRASES.start)).toHaveLength(1)
      // 走り出しは胸の揺れで決めた（RUN_GATE.order の最初）。3秒の窓 + 3秒続けて、のあいだに分かる
      const on = events.find((e) => e.startsWith('sensor:run on'))!
      expect(on).toMatch(/^sensor:run on 胸 /)
      expect(events).toContain(PHRASES.start)
      expect(r.runSec).toBeGreaterThan(10 - RUN_GATE.startSec - RUN_GATE.win - 1)
      expect(r.runSec).toBeLessThanOrEqual(10)
      // 2つの立ち方を測る前に走り出した（ポーチに入れる間に立っていただけ）：「まだ測っていません」を1回
      expect(said.filter((x) => x === PHRASES.poseLater)).toHaveLength(1)
      // 止まって（信号・給水）、また走る：「始めます」は言い直さない。止まった間は、立ち方を a の案内から測る（下の「立ち方を測る前に走り出したら」）
      t = sendAll('stand', t, 10, r)
      expect(r.phase).toBe('stand')
      t = sendAll('run', t, 10, r)
      expect(r.phase).toBe('run')
      expect(said.filter((x) => x === PHRASES.start)).toHaveLength(1)
      expect(said.filter((x) => x === PHRASES.poseLater)).toHaveLength(1)
      expect(events.filter((e) => e.startsWith('sensor:run on'))).toHaveLength(2)
      r.finish()
      for (const n of hub.nodes) if (n.status === 'connected') n.status = 'idle'
      hub.refresh()
    }
  })

  it('胸も頭もなく足首だけでも、揺れで走り出しが分かり、声で知らせる。腰スマホ（声の案内なし）では言わない', () => {
    connect(['左足首'])
    const said: string[] = []
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text), say: (x) => said.push(x) })
    let t = performance.now() / 1000
    t = send('左足首', 'walk', t, 10, r)
    expect(said).not.toContain(PHRASES.start)
    send('左足首', 'run', t, 10, r)
    expect(r.phase).toBe('run')
    expect(events.some((e) => e.startsWith('sensor:run on 左足首'))).toBe(true)
    expect(said.filter((x) => x === PHRASES.start)).toHaveLength(1)
    r.finish()
    // 腰スマホ：スマホ版の声があるので、センサーの側からは言わない（say を渡さない）
    const w = new SensorRunner({ onEvent: (_t, text) => events.push(text) })
    send('左足首', 'run', t + 20, 10, w)
    expect(w.phase).toBe('run')
    w.finish()
  })

  it('案内の声を話している間にじっとしても、測らない（言い終えてから3秒で測る）', () => {
    connect(['胸'])
    let speaking = true
    const r = new SensorRunner({ onEvent: () => {}, say: () => {}, speaking: () => speaking })
    let t = performance.now() / 1000
    // ポーチに入れる間（SENSOR_RUN_SAY.pouch 秒）を過ぎるまで話している
    t = send('胸', 'slouch', t, SENSOR_RUN_SAY.pouch + 1, r)
    expect(r.stage).toBe('a')
    speaking = false
    t = send('胸', 'slouch', t, 2, r)
    expect(r.stage).toBe('a')
    t = send('胸', 'slouch', t, 2, r)
    expect(r.stage).toBe('b')
    // b の案内を話している間も測らない
    speaking = true
    t = send('胸', 'stand', t, 6, r)
    expect(r.stoodAt).toBe(null)
    speaking = false
    t = send('胸', 'stand', t, 2, r)
    expect(r.stoodAt).toBe(null)
    send('胸', 'stand', t, 2, r)
    expect(r.stoodAt).not.toBe(null)
  })

  it('立ち方を測る前に走り出したら「まだ測っていません」を1回言い、止まったときに a の案内から測る（黙って a を測らない）。測れたら、そこから胸を見る', () => {
    connect(['胸'])
    const events: [number, string][] = []
    const said: [number, string][] = []
    let now = 0
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), say: (x) => said.push([now, x]) })
    const go = (kind: Kind, from: number, sec: number) => {
      let t = from
      for (let k = 0; k < Math.round(sec * 10); k++) {
        now = t
        t = send('胸', kind, t, 0.1, r)
      }
      return t
    }
    let t = performance.now() / 1000
    t = go('walk', t, SENSOR_RUN_SAY.pouch - 1) // ポーチに入れて、すぐ走り出す
    t = go('run', t, 15)
    expect(r.phase).toBe('run')
    expect(r.stoodAt).toBe(null)
    const later = said.filter(([, x]) => x === PHRASES.poseLater)
    expect(later).toHaveLength(1)
    // 測っていないので、背中を丸めても知らせない
    t = go('hunch', t, 10)
    expect(events.some(([, e]) => e.startsWith('sensor:hunch'))).toBe(false)
    // 信号で止まる（いつもの楽な立ち方で、じっとしている）：止まったと分かってから a の案内を言い、言い終えてから測る
    const habitBefore = said.filter(([, x]) => x === PHRASES.poseHabit).length
    const stop = t
    while (r.stage === 'a' && t - stop < 20) t = go('slouch', t, 0.1)
    const habit = said.filter(([, x]) => x === PHRASES.poseHabit)
    expect(habit.length).toBe(habitBefore + 1)
    const poseA = events.find(([, e]) => e.startsWith('sensor:pose a'))
    expect(poseA).toBeDefined()
    expect(poseA![0]).toBeGreaterThan(habit.at(-1)![0] + STILL.sec - 0.2)
    expect(r.stage).toBe('b')
    expect(r.phase).toBe('stand')
    expect(said.at(-1)![1]).toBe(PHRASES.poseOpen)
    // b：胸を開いて止まる → 登録
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null)
    expect(r.poseResult!.parts.find((p) => p.key === 'chest')).toMatchObject({ mode: 'pose' })
    expect(said.at(-1)![1]).toBe(PHRASES.poseDone)
    // また走る：「まだ測っていません」は言い直さず、走る前傾を覚えたあと猫背を知らせる
    t = go('run', t, 50)
    t = go('hunch', t, 10)
    expect(said.filter(([, x]) => x === PHRASES.poseLater)).toHaveLength(1)
    expect(events.some(([, e]) => e.startsWith('sensor:runLean'))).toBe(true)
    return new Promise<void>((done) =>
      setTimeout(() => {
        expect(events.some(([, e]) => e.startsWith('sensor:hunch'))).toBe(true)
        r.finish()
        done()
      }, 0),
    )
  })

  it('震わせない（haptic: false。テスト用のページ /lab/ の答えつきの記録）：猫背を見分けたら記録だけ残し（「 (silent)」の印）、センサーは震わせない', () => {
    connect(['胸'])
    const buzz = vi.spyOn(sensors, 'buzz').mockResolvedValue(true)
    const events: [number, string][] = []
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), haptic: false })
    let t = performance.now() / 1000
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null) // 声の案内なしで、じっと立った3秒を立った姿勢にする
    expect(r.stoodAt).not.toBe(null)
    for (let k = 0; k < 500; k++) t = send('胸', 'run', t, 0.1, r)
    for (let k = 0; k < 100; k++) t = send('胸', 'hunch', t, 0.1, r)
    return new Promise<void>((done) =>
      setTimeout(() => {
        const cue = events.find(([, e]) => e.startsWith('sensor:hunch '))
        expect(cue?.[1]).toMatch(/ \(silent\)$/)
        expect(buzz).not.toHaveBeenCalled()
        buzz.mockRestore()
        r.finish()
        done()
      }, 0),
    )
  })

  it('センサーラン：始めるとき、電池が少ない（BATTERY_LOW 以下）センサーを、つながっていない場所といっしょに、立ち方の案内の前に言う', () => {
    connect(['胸', '頭'])
    const h = hub.nodes[node('頭')] as unknown as { battery: number | null }
    const c = hub.nodes[node('胸')] as unknown as { battery: number | null }
    h.battery = 3.6 // 約 8%
    c.battery = 4.1
    hub.refresh()
    const said: string[] = []
    const r = new SensorRunner({ onEvent: () => {}, say: (x) => said.push(x) })
    let t = performance.now() / 1000
    t = send('胸', 'walk', t, SENSOR_RUN_SAY.pouch + 0.2, r)
    send('胸', 'slouch', t, 1.5, r)
    const k = said.indexOf(PHRASES.poseHabit)
    expect(k).toBeGreaterThan(0)
    expect(said.slice(0, k)).toContain(PHRASES.sensorBatteryHead)
    expect(said).not.toContain(PHRASES.sensorBatteryChest)
    expect(said.slice(0, k)).toContain(noticeText('左足首', 'missing'))
    h.battery = null
    c.battery = null
    hub.refresh()
    r.finish()
  })

  it('2つの立ち方の差が小さい：案内して測り直し（POSE.retries 回）、それでも小さければ b を基準にしたまま見る（前の向きは走り出しの前傾から）。測った回ごとに記録に残す', () => {
    connect(['胸'])
    const events: string[] = []
    const said: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text), say: (x) => said.push(x) })
    let t = performance.now() / 1000
    for (let i = 0; i < POSE.retries; i++) {
      t = sendUntil('胸', 'stand', t, r, () => r.stage === 'b') // a（変えていない）
      t = sendUntil('胸', 'stand', t, r, () => r.stage === 'a') // b
      expect(r.stoodAt).toBe(null)
      expect(r.stage).toBe('a')
      expect(said.filter((x) => x === PHRASES.poseRetry)).toHaveLength(i + 1)
    }
    t = sendUntil('胸', 'stand', t, r, () => r.stage === 'b')
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null)
    expect(r.stoodAt).not.toBe(null)
    expect(r.poseResult!.parts.find((p) => p.key === 'chest')!.mode).toBe('small')
    // 今までの見方にはもどさない。ベルトを確かめてもらう
    expect(said).toContain(PHRASES.poseChestStill)
    expect(said).not.toContain(PHRASES.poseSmall)
    expect(events.filter((e) => e.startsWith('sensor:poseDiff'))).toHaveLength(POSE.retries + 1)
    expect(events.some((e) => e.startsWith('sensor:poseSmall 胸'))).toBe(true)
    expect(events.some((e) => e.startsWith('sensor:poseFallback 胸'))).toBe(false)
    const log = r.session.current()!
    expect(log.pose).toMatchObject({ mode: 'small', tries: POSE.retries + 1, line: 5 })
    expect(log.pose!.degs).toHaveLength(POSE.retries + 1)
    // 測った回ごとの a・b・角度・b の案内の間にいちばん傾いた角度（前は最後の回の a・b だけ）
    expect(log.poseAttempts).toHaveLength(POSE.retries + 1)
    for (const [k, x] of log.poseAttempts!.entries()) {
      expect(x).toMatchObject({ try: k + 1 })
      expect(x.a).toHaveLength(3)
      expect(x.b).toHaveLength(3)
      expect(x.deg!).toBeLessThan(1)
      expect(x.peak!).toBeLessThan(2)
    }
    // 走る：前の向きは走り出しの前傾（前へ 12°）から決め、基準は その速さで正しい前傾（走り出しの前傾が上限）。線は + poseLine
    send('胸', 'run', t, 50, r)
    const rl = r.session.current()!.runLean!
    expect(rl).toMatchObject({ dir: 'run', by: 'speed' })
    expect(rl.deg).toBeGreaterThan(11)
    expect(rl.offset!).toBeCloseTo(rl.deg, 1) // 正しい前傾（講師の速さ 21.7°）を走り出しの前傾まで下げた
    expect(events).toContain('sensor:runDir 胸 run')
    r.finish()
  })

  it('b の案内の間に胸がどれだけ傾いたか（peak）を、測った回ごとに残す', () => {
    connect(['胸'])
    const r = new SensorRunner({ onEvent: () => {}, say: () => {} })
    let t = performance.now() / 1000
    t = sendUntil('胸', 'slouch', t, r, () => r.stage === 'b') // a：前へ 15°
    t = send('胸', 'stand', t, 2, r) // 胸を開く途中
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null) // b：0°
    const at = r.session.current()!.poseAttempts!
    expect(at).toHaveLength(1)
    expect(at[0].deg!).toBeCloseTo(SLOUCH, 0)
    expect(at[0].peak!).toBeGreaterThan(SLOUCH - 1.5)
    r.finish()
  })

  it('猫背のまま走り出しても（走り出しから 30°）、2つの立ち方で見れば知らせる', () => {
    connect(['胸'])
    const r = new SensorRunner({ onEvent: () => {}, say: () => {} })
    let t = performance.now() / 1000
    t = sendUntil('胸', 'slouch', t, r, () => r.stage === 'b')
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null)
    send('胸', 'hunch', t, 70, r)
    const log = r.finish()!
    expect(log.runLean!.deg).toBeGreaterThan(25)
    // 差し引くのは、その速さで正しい胸の前傾（ベルトの速さも足首もないので、講師の速さのよい例）。走り出しの 30° にはよらない
    expect(log.runLean).toMatchObject({ offset: expectedChest().deg, by: 'speed', kmh: null, speedBy: 'none' })
    return new Promise<void>((done) =>
      setTimeout(() => {
        expect(log.cues.length).toBeGreaterThan(3)
        done()
      }, 0),
    )
  })

  it('トレッドミルでベルトの速さを入れたら、胸の正しい前傾はその速さのよい例から決める。腰のスマホの向きも、2つの立ち方とあわせて記録する', () => {
    connect(['胸'])
    const events: string[] = []
    // 腰のスマホ：胸と同じく、a で前へ 6°・b でまっすぐ、走ると前へ 4°（スマホの軸の重力の向き。m/s² の大きさは向きに効かない）
    let emit: (e: MotionLike) => void = () => {}
    let waistDeg = 0
    let now = performance.now() / 1000
    const waist = new WaistPhone((_t, text) => events.push(text), (cb) => ((emit = cb), () => {}), () => now)
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text), say: () => {}, belt: () => 9, waist })
    const g = (deg: number) => ({ accelerationIncludingGravity: { x: 9.8 * Math.sin((deg * Math.PI) / 180), y: 0, z: 9.8 * Math.cos((deg * Math.PI) / 180) }, rotationRate: null })
    // 胸の値が届くたび（0.1秒ごと）に、腰のスマホの値を6件（60回/秒）
    const offPkt = sensors.onPacket((_n, t) => {
      for (let i = 1; i <= 6; i++) {
        now = t - 0.1 + i / 60
        emit(g(waistDeg))
      }
    })
    let t = performance.now() / 1000
    waistDeg = 6
    t = sendUntil('胸', 'slouch', t, r, () => r.stage === 'b')
    waistDeg = 0
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null)
    waistDeg = 4
    send('胸', 'hunch', t, 70, r)
    offPkt()
    const log = r.finish()!
    expect(log.runLean).toMatchObject({ offset: expectedChest(9).deg, by: 'speed', kmh: 9, speedBy: 'belt' })
    expect(events.some((e) => /^sensor:runLean .* speed 9 belt/.test(e))).toBe(true)
    expect(log.waist).toMatchObject({ mode: 'pose' })
    expect(log.waist!.deg!).toBeCloseTo(6, 0)
    expect(events).toContain('waist: on')
    const iw = log.secCols!.indexOf('waist')
    const ih = log.secCols!.indexOf('wHz')
    const last = log.sec!.filter((row) => row[iw] !== null).pop()!
    expect(last[iw]!).toBeCloseTo(4, 0)
    expect(last[ih]!).toBeGreaterThan(0)
    // 腰落ち（記録だけ）の欄と、腰のスマホの生の値（テスト期間。sensors.waistRaw は60秒ごとに端末へ書き出す）
    for (const c of ['wCad', 'wDuty', 'wPeak', 'wSitIdx', 'wSit', 'wSkip']) expect(log.secCols).toContain(c)
    const raw = (log as typeof log & WaistRawLog).waistRaw!
    expect((log as typeof log & WaistRawLog).waistRawCols).toEqual(WAIST_RAW_COLUMNS)
    expect(raw.length).toBeGreaterThan(100)
    expect(raw[raw.length - 1]).toHaveLength(WAIST_RAW_COLUMNS.length)
    expect(SENSOR_LOG_PATHS).toContain('sensors.waistRaw')
  })

  it('正しい前傾（ベルト時速9.1km で 20.0°）が走り出しの胸（12°）より大きければ、走り出しの胸まで下げて、記録と events に残す', () => {
    connect(['胸'])
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text), say: () => {}, belt: () => 9.1 })
    let t = performance.now() / 1000
    t = sendUntil('胸', 'slouch', t, r, () => r.stage === 'b')
    t = sendUntil('胸', 'stand', t, r, () => r.stoodAt !== null)
    send('胸', 'run', t, 50, r)
    const log = r.finish()!
    expect(log.runLean).toMatchObject({ by: 'speed', kmh: 9.1, speedBy: 'belt', expect: 20 })
    expect(log.runLean!.offset!).toBeCloseTo(log.runLean!.deg, 1)
    expect(events.some((e) => /^sensor:expectCap 胸 expect 20\.0 run 1[12]\.\d$/.test(e))).toBe(true)
  })

  it('頭だけ：いつもの頭（前へ15°）と顎を引いた頭で測り、前に出たまま走り出すと走る前傾を覚える前から震わせ、直すとほめる（声は出さない）', () => {
    connect(['頭'])
    const events: [number, string][] = []
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), say: () => {} })
    let t = performance.now() / 1000
    t = sendUntil('頭', 'slouch', t, r, () => r.stage === 'b')
    t = sendUntil('頭', 'stand', t, r, () => r.stoodAt !== null)
    expect(r.poseResult!.parts.find((p) => p.key === 'head')).toMatchObject({ mode: 'pose' })
    // 前へ 12° のまま走り出す（いつもの頭 15° に近い）：差し引くのは HEAD.poseCap までなので、線 3 + 8 = 11° を越える
    t = send('頭', 'run', t, 25, r)
    const runOn = events.find((e) => e[1].startsWith('sensor:run on'))![0]
    t = send('頭', 'runOpen', t, 10, r)
    const log = r.current()!
    expect(log.head!.runLean).toBeUndefined() // まだ覚えていない（走って40秒まで）
    const ok = events.filter((e) => e[1].startsWith('sensor:headOk'))
    expect(ok).toHaveLength(1)
    return new Promise<void>((done) =>
      setTimeout(() => {
        const cues = events.filter((e) => e[1].startsWith('sensor:head ')).map((e) => e[0])
        expect(cues.length).toBeGreaterThan(0)
        expect(cues[0] - runOn).toBeLessThan(HEAD.poseStart + HEAD.poseHold + 1)
        expect(ok[0][0]).toBeGreaterThan(cues[cues.length - 1])
        r.finish()
        done()
      }, 0),
    )
  })

  it('腰スマホ（声の案内なし）は、今までどおり1つの立ち方を覚える', () => {
    connect(['胸'])
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text) })
    let t = performance.now() / 1000
    t = send('胸', 'stand', t, 4, r)
    expect(r.stoodAt).not.toBe(null)
    expect(events).toContain('sensor:autoStand')
    expect(events.some((e) => e.startsWith('sensor:pose'))).toBe(false)
    r.finish()
  })

  it('アプリが止まっていた（画面が消えた）間を events に残す。足首だけなら立つ案内は出さない', () => {
    connect(['左足首'])
    const events: string[] = []
    const said: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text), say: (x) => said.push(x) })
    expect(r.phase).toBe('ready')
    const t = performance.now() / 1000
    r.tick(t + 0.1)
    r.tick(t + 10)
    expect(r.gaps).toBe(1)
    // つながっていない場所を1つずつ言い終えてから、待つ案内
    for (let k = 1; k <= 10; k++) r.tick(t + 10 + k * 0.1)
    expect(said).toContain(noticeText('頭', 'missing'))
    expect(events.some((e) => e.startsWith('sensor:gap'))).toBe(true)
    expect(said).not.toContain(PHRASES.poseHabit)
    expect(said).toContain(PHRASES.waitRun)
    expect(r.trunk).toBe(false)
    r.finish()
    expect(r.finish()).toBe(undefined) // 2回目も同じ（値が届いていない）
  })

  it('カメラ版：走っているかと立った姿勢は外から渡す（センサーでは決めない）', () => {
    connect(['胸'])
    let running = false
    const r = new SensorRunner({ onEvent: () => {}, running: () => running })
    expect(r.gate).toBe(null)
    let t = performance.now() / 1000
    t = send('胸', 'stand', t, 4, r)
    expect(r.stoodAt).toBe(null) // カメラが直立の基準を取るまでは覚えない
    r.stand(t, 3)
    expect(r.stoodAt).toBe(t)
    running = true
    send('胸', 'stand', t, 5, r) // 揺れなくても、カメラが走っていると言えば走っている
    expect(r.runSec).toBeGreaterThan(4)
    r.finish()
  })
})

// 走っている途中で、1つのセンサーが止まった・切れた（2026-11-14 の外の走りで、はんだを直したばかりの頭の1番が途中で抜けた）
describe('途中でセンサーが止まったとき', () => {
  afterEach(() => {
    for (const n of hub.nodes) if (n.status === 'connected') n.status = 'idle'
    hub.refresh()
  })
  // 0.1秒ごとに、場所ごとの値を流す（kinds に入れなかった場所は、その間なにも届かない＝止まった）
  function sendMany(kinds: Partial<Record<string, Kind>>, from: number, sec: number, runner: SensorRunner) {
    for (let k = 0; k < Math.round(sec * HZ); k += 10) {
      const t = from + k / HZ
      for (const [place, kind] of Object.entries(kinds)) {
        const samples = Array.from({ length: 10 }, (_, j) => {
          const v = imu(kind!, t + j / HZ, k + j)
          return { seq: seq++ & 0xffff, t: Math.round((t + j / HZ) * 1000), g: v.g, a: v.a, raw: new Uint8Array(12) }
        })
        for (const fn of hub.listeners) fn(node(place), t + 0.09, { seq: samples[0].seq, range: 16, n: 10, samples })
      }
      runner.tick(t + 0.09)
    }
    return from + sec
  }

  it('頭の値が止まっても、胸はそのまま猫背を知らせる。止まった・戻ったを events に残し、戻れば頭もまた見る', async () => {
    connect(['胸', '頭'])
    const events: [number, string][] = []
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), say: () => {} })
    let t = performance.now() / 1000
    t = sendUntil('胸', 'slouch', t, r, () => r.stage === 'b')
    // sendUntil は1か所ずつなので、2つの立ち方は胸と頭をいっしょに流して測り直す
    while (r.stoodAt === null && t < performance.now() / 1000 + 120) {
      t = sendMany({ 胸: r.stage === 'a' ? 'slouch' : 'stand', 頭: r.stage === 'a' ? 'slouch' : 'stand' }, t, 0.1, r)
    }
    expect(r.stoodAt).not.toBe(null)
    t = sendMany({ 胸: 'run', 頭: 'runOpen' }, t, 50, r)
    expect(r.phase).toBe('run')
    // 頭が止まる（つながったまま値だけ来ない）。その間に背中を丸める
    const stopAt = t
    t = sendMany({ 胸: 'hunch' }, t, 20, r)
    expect(r.phase).toBe('run') // 走っているかは胸で見るので、頭が止まっても止まらない
    expect(events.some(([, e]) => e === 'sensor:stall 頭')).toBe(true)
    const stall = events.find(([, e]) => e === 'sensor:stall 頭')![0]
    expect(stall - stopAt).toBeLessThan(SENSOR_STALL.sec + 0.5)
    // 頭が戻る
    t = sendMany({ 胸: 'run', 頭: 'runOpen' }, t, 5, r)
    expect(events.some(([, e]) => /^sensor:resume 頭 \d/.test(e))).toBe(true)
    const log = r.current()!
    const ih = log.secCols!.indexOf('head')
    expect(log.sec!.at(-1)![ih]).not.toBe(null) // 頭の傾きをまた見ている
    await new Promise((ok) => setTimeout(ok, 0)) // 振動を送れたかを待ってから数える
    const cues = events.filter(([, e]) => e.startsWith('sensor:hunch ')).map(([at]) => at)
    expect(cues.some((at) => at > stopAt && at < stopAt + 20)).toBe(true)
    r.finish()
  })

  it('センサーラン：つながっていない場所を立ち方の案内の前に、走っている間の途切れは「切れました」「戻りました」を声で言う（ほかの声と重ねない）。結果の画面に回数と秒', () => {
    connect(['胸', '頭'])
    // 声：言うと2秒話している（話している間は、次の知らせを待つ）
    const said: [number, string][] = []
    let busyUntil = 0
    let clock = 0
    const r = new SensorRunner({
      onEvent: () => {},
      say: (x) => {
        said.push([clock, x])
        busyUntil = clock + 2
      },
      speaking: () => clock < busyUntil,
    })
    const step = (kinds: Partial<Record<string, Kind>>, from: number, sec: number) => {
      let t = from
      for (let k = 0; k < Math.round(sec * 10); k++) {
        clock = t
        t = sendMany(kinds, t, 0.1, r)
      }
      return t
    }
    let t = performance.now() / 1000
    const t0 = t
    t = step({ 胸: 'walk', 頭: 'walk' }, t, SENSOR_RUN_SAY.pouch + 0.5)
    const missing = SLOTS.filter((x) => x.name && x.place !== '胸' && x.place !== '頭').map((x) => noticeText(x.place, 'missing'))
    // ポーチに入れる間は言わない。そのあと、つながっていない場所を1つずつ（前の声を言い終えてから）
    t = step({ 胸: 'slouch', 頭: 'slouch' }, t, 2 * missing.length + 1)
    expect(said.slice(0, missing.length).map((x) => x[1])).toEqual(missing)
    expect(said[0][0] - t0).toBeGreaterThan(SENSOR_RUN_SAY.pouch - 0.15)
    said.slice(1, missing.length).forEach((x, i) => expect(x[0] - said[i][0]).toBeGreaterThan(1.95))
    expect(said[missing.length][1]).toBe(PHRASES.poseHabit)
    // 2つの立ち方を測って走る
    while (r.stoodAt === null && t - t0 < 200) t = step({ 胸: r.stage === 'a' ? 'slouch' : 'stand', 頭: r.stage === 'a' ? 'slouch' : 'stand' }, t, 0.1)
    expect(r.stoodAt).not.toBe(null)
    t = step({ 胸: 'run', 頭: 'runOpen' }, t, 50)
    expect(r.phase).toBe('run')
    // 頭が30秒途切れる → 約10秒で「切れました」を1回、戻ったら「戻りました」を1回
    const off = t
    const n = said.length
    t = step({ 胸: 'run' }, t, 30)
    t = step({ 胸: 'run', 頭: 'runOpen' }, t, 5)
    const after = said.slice(n)
    expect(after.map((x) => x[1])).toEqual([PHRASES.sensorLostHead, PHRASES.sensorBackHead])
    expect(after[0][0] - off).toBeGreaterThan(SENSOR_NOTICE.after - 0.5)
    expect(after[0][0] - off).toBeLessThan(SENSOR_NOTICE.after + 1)
    expect(r.phase).toBe('run') // 頭が途切れても、走っているかは胸で見る
    const w = r.watch!.summary(t)
    expect(w.drops).toEqual([{ place: '頭', n: 1, sec: expect.any(Number) }])
    expect(w.drops[0].sec).toBeGreaterThanOrEqual(29)
    expect(w.missing).toEqual(SLOTS.filter((x) => x.name && x.place !== '胸' && x.place !== '頭').map((x) => x.place))
    r.finish()
  })

  it('tick の中のエラーは events に残し（はじめの数回だけ）、そのあとも動き続ける', () => {
    connect(['胸'])
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text) })
    let t = performance.now() / 1000
    t = send('胸', 'run', t, 10, r)
    expect(r.phase).toBe('run')
    const orig = r.session.tick
    r.session.tick = () => {
      throw new Error('tick のエラー')
    }
    for (let k = 1; k <= 10; k++) r.tick(t + k * 0.1)
    r.session.tick = orig
    const errs = events.filter((e) => e === 'sensor:error Error: tick のエラー')
    expect(errs.length).toBeGreaterThan(0)
    expect(errs.length).toBeLessThan(10)
    const n = r.runSec
    send('胸', 'run', t + 1.1, 2, r)
    expect(r.phase).toBe('run')
    expect(r.runSec).toBeGreaterThan(n)
    r.finish()
  })

  it('付けているのにつながっていない場所は events に sensor:missing で残し、記録の nodes に前の版や電池を入れない', () => {
    connect(['胸'])
    // 頭は前の走りでつないでいた（版と電池が残っている）が、今はつながっていない
    const h = hub.nodes[node('頭')] as unknown as { status: string; fw: string | null; battery: number | null; lostTotal: number }
    h.status = 'idle'
    h.fw = '2026-11-11.1'
    h.battery = 3.9
    h.lostTotal = 7
    hub.refresh()
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text) })
    expect(events).toContain('sensor:missing 頭 idle')
    expect(events.some((e) => e.startsWith('sensor:missing 胸'))).toBe(false)
    send('胸', 'stand', performance.now() / 1000, 2, r)
    const log = r.finish()!
    const headNode = log.nodes[node('頭')]
    expect(headNode.fw).toBeUndefined()
    expect(headNode.battery).toBeUndefined()
    expect(headNode.lost).toBeUndefined()
    expect(log.nodes[node('胸')].lost).toBe(0)
    h.fw = null
    h.battery = null
    h.lostTotal = 0
    hub.refresh()
  })

  it('走っている途中でつなぎ直せなかった理由（ble.ts の diag に増えた行）も、events に sensor:ble で残す', () => {
    connect(['胸'])
    const events: string[] = []
    const r = new SensorRunner({ onEvent: (_t, text) => events.push(text) })
    const t = performance.now() / 1000
    r.tick(t + 0.1)
    ;(sensors as unknown as { note: (x: string) => void }).note('頭（RFC-IMU-1）: つなぎ直せない（1回目）number 2')
    r.tick(t + 0.2)
    r.tick(t + 0.3)
    expect(events.filter((e) => e === 'sensor:ble 頭（RFC-IMU-1）: つなぎ直せない（1回目）number 2')).toHaveLength(1)
    r.finish()
  })
})

// 胸のセンサーなしで走るとき（params.ts の NO_CHEST。確かめは sim/result-no-chest-runs.md）：体を曲げた（立ち止まって物を拾う）を、胸の代わりに足首の歩で見る。
// 2026-11-04 の物を拾った3回は、胸の値を抜いて流すと頭が1回ずつ震えた（最後の1歩から 2.2〜2.8秒）
describe('胸のセンサーなしで走るとき（NO_CHEST：歩が止まったら頭を知らせない）', () => {
  afterEach(() => {
    for (const n of hub.nodes) if (n.status === 'connected') n.status = 'idle'
    hub.refresh()
  })
  // 0.1秒ごとに、場所ごとの値を流す。steps：足首の1歩が 0.3秒ごとに決まったことにする（足首の見分けは通さず、決まった1歩を直接入れる。足首の値そのものは止まった形）
  function sendMany(kinds: Partial<Record<string, Kind>>, from: number, sec: number, runner: SensorRunner, steps: boolean) {
    const contact = (runner.session as unknown as { contact: ContactCoach }).contact
    for (let k = 0; k < Math.round(sec * HZ); k += 10) {
      const t = from + k / HZ
      for (const [place, kind] of Object.entries(kinds)) {
        const samples = Array.from({ length: 10 }, (_, j) => {
          const v = imu(kind!, t + j / HZ, k + j)
          return { seq: seq++ & 0xffff, t: Math.round((t + j / HZ) * 1000), g: v.g, a: v.a, raw: new Uint8Array(12) }
        })
        for (const fn of hub.listeners) fn(node(place), t + 0.09, { seq: samples[0].seq, range: 16, n: 10, samples })
      }
      if (steps && (k / 10) % 3 === 0) contact.addStep((k / 30) % 2 ? 'R' : 'L', t + 0.09, { ic: t, to: t + 0.26, ct: 0.26, stride: 0.72, df: 0.36, rom: 70, v: 9, impact: 4, peak: 450 })
      runner.tick(t + 0.09)
    }
    return from + sec
  }
  // カメラ版の形（走っているか・立った姿勢は外から渡す）で、立つ → 45秒走って走る前傾を覚える、まで進める
  function start(places: Partial<Record<string, Kind>>) {
    connect(Object.keys(places))
    const events: [number, string][] = []
    let running = false
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), running: () => running })
    let t = performance.now() / 1000
    t = sendMany(Object.fromEntries(Object.keys(places).map((p) => [p, 'stand' as Kind])), t, 4, r, false)
    r.stand(t, 3)
    running = true
    t = sendMany(places, t, 45, r, true)
    return { r, events, t }
  }
  const flush = () => new Promise((ok) => setTimeout(ok, 0)) // 振動を送れたかを待ってから、知らせの events が入る
  const headCues = (events: [number, string][], from: number, to: number) => events.filter(([at, e]) => e.startsWith('sensor:head ') && at > from && at <= to)

  it('頭と足首：走り続けたまま頭が大きく下がれば、今までどおり知らせる（歩は止まっていない）', async () => {
    const { r, events, t } = start({ 頭: 'run', 左足首: 'stand' })
    sendMany({ 頭: 'down', 左足首: 'stand' }, t, 8, r, true)
    await flush()
    expect(headCues(events, t, t + 8).length).toBeGreaterThan(0)
    expect(events.some(([, e]) => e.startsWith('sensor:noStep'))).toBe(false)
    r.finish()
  })

  it('頭と足首：歩が止まって頭が大きく下がったら（物を拾う）、頭を知らせない。歩が戻って bendAfter 秒たてば、また知らせる', async () => {
    const { r, events, t } = start({ 頭: 'run', 左足首: 'stand' })
    // 立ち止まってかがむ 8秒（足首の値は届いているが、1歩は決まらない。「走っている」はまだ変わらない）
    let u = sendMany({ 頭: 'down', 左足首: 'stand' }, t, 8, r, false)
    await flush()
    expect(headCues(events, t, u)).toHaveLength(0)
    const stops = events.filter(([, e]) => e.startsWith('sensor:noStep '))
    expect(stops).toHaveLength(1) // 止まり始めに1回だけ残す
    expect(stops[0][0] - t).toBeGreaterThan(NO_CHEST.stepStop - 0.4)
    expect(stops[0][0] - t).toBeLessThan(NO_CHEST.stepStop + 0.5)
    // 走り直す：戻ってすぐは知らせない
    const back = u
    u = sendMany({ 頭: 'run', 左足首: 'stand' }, u, 8, r, true)
    await flush()
    expect(headCues(events, back, u)).toHaveLength(0)
    // 走ったまま頭が前に出れば、知らせる
    const again = u
    u = sendMany({ 頭: 'down', 左足首: 'stand' }, u, 8, r, true)
    await flush()
    expect(headCues(events, again, u).length).toBeGreaterThan(0)
    r.finish()
  })

  it('胸の値が来ている走りでは、歩が止まっても今までどおり（胸だけで体を曲げたかを見る。胸が立ったままなら、頭を知らせる）', async () => {
    const { r, events, t } = start({ 胸: 'run', 頭: 'run', 左足首: 'stand' })
    sendMany({ 胸: 'run', 頭: 'down', 左足首: 'stand' }, t, 8, r, false)
    await flush()
    expect(headCues(events, t, t + 8).length).toBeGreaterThan(0)
    expect(events.some(([, e]) => e.startsWith('sensor:noStep'))).toBe(false)
    r.finish()
  })

  it('足首の値が来ていない・まだ1歩も決まっていないときは、今までどおり頭を知らせる', async () => {
    // 足首の値ごと止まった（切れた・固まった）
    const a = start({ 頭: 'run', 左足首: 'stand' })
    sendMany({ 頭: 'down' }, a.t, 8, a.r, false)
    await flush()
    expect(headCues(a.events, a.t, a.t + 8).length).toBeGreaterThan(0)
    a.r.finish()
    for (const n of hub.nodes) if (n.status === 'connected') n.status = 'idle'
    hub.refresh()
    // 足首はつながっているが、1歩が1つも決まっていない（走り出し）
    connect(['頭', '左足首'])
    const events: [number, string][] = []
    let running = false
    const r = new SensorRunner({ onEvent: (t, text) => events.push([t, text]), running: () => running })
    let t = performance.now() / 1000
    t = sendMany({ 頭: 'stand', 左足首: 'stand' }, t, 4, r, false)
    r.stand(t, 3)
    running = true
    t = sendMany({ 頭: 'run', 左足首: 'stand' }, t, 45, r, false)
    sendMany({ 頭: 'down', 左足首: 'stand' }, t, 8, r, false)
    await flush()
    expect(headCues(events, t, t + 8).length).toBeGreaterThan(0)
    expect(events.some(([, e]) => e.startsWith('sensor:noStep'))).toBe(false)
    r.finish()
  })

  it('1歩が stepRecent 秒より決まらないままなら、止めるのをやめる（足首のセンサーが1歩を見つけられなくなったときに、頭を黙らせ続けない）', async () => {
    const { r, events, t } = start({ 頭: 'run', 左足首: 'stand' })
    sendMany({ 頭: 'down', 左足首: 'stand' }, t, NO_CHEST.stepRecent + HEAD.bendAfter + 10, r, false)
    await flush()
    const cues = headCues(events, t, t + NO_CHEST.stepRecent + HEAD.bendAfter + 10)
    expect(cues.length).toBeGreaterThan(0)
    expect(cues[0][0] - t).toBeGreaterThan(NO_CHEST.stepRecent + HEAD.bendAfter - 0.5)
    r.finish()
  })
})

describe('センサーランの結果の数え方', () => {
  it('知らせた回数・体を曲げた・止まっていた・立った姿勢（前の記録：まとめに回数がなく、events から数える）', () => {
    const log = {
      id: 'sensor-log-1', startedAt: 1, width: 0, height: 0, columns: [], points: [], phases: [], rows: [], mode: 'sensor',
      events: [[1, 'sensor:contact sit 2.1'], [2, 'sensor:contact longL 16'], [3, 'sensor:contactOk sit'], [4, 'sensor:contact longR 17'], [5, 'sensor:contact stride 8.2'], [6, 'sensor:capped 胸']],
      sensors: { version: 1, nodes: [], stride: 2, blocks: [], cues: [[1, 20, 1], [2, 21, 0]], head: { cues: [[3, 40, 1]] }, bends: [[5, 80]] },
      summary: { runSec: 600, gaps: 2, stood: false, trunk: true },
    } as unknown as RunLog
    expect(sensorRunCounts(log)).toEqual({ runMin: 10, chest: 2, head: 1, sit: 1, side: 2, stride: 1, capped: 1, bends: 1, gaps: 2, stood: false, trunk: true })
  })

  it('まとめに回数があれば、そこから数える', () => {
    const log = {
      id: 'sensor-log-2', startedAt: 1, width: 0, height: 0, columns: [], points: [], phases: [], rows: [], mode: 'sensor', events: [],
      sensors: { version: 1, nodes: [], stride: 2, blocks: [], cues: [[1, 20, 1]] },
      summary: { runSec: 7200, gaps: 0, stood: true, trunk: true, cues: { chest: 1, head: 0, sit: 3, longL: 2, longR: 1, stride: 4 }, capped: { chest: 0, head: 0, sit: 1, longL: 0, longR: 0, stride: 1 }, slips: { chest: 0, head: 0 }, gps: 'on' },
    } as unknown as RunLog
    expect(sensorRunCounts(log)).toMatchObject({ runMin: 120, chest: 1, sit: 3, side: 3, stride: 4, capped: 2 })
  })
})
