import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LogChunk } from '../../../core/logChunks'
import type { RunLog } from '../../../core/types'
import { BUZZ, DATA, fakeNative, SERVICE, packet, sensor } from './fakeBle'
import type { ShimBluetooth } from './btShim'
import type { SensorRunnerOptions } from '../runner'

// 画面を消しても続けるセンサーラン（native/core.ts。アプリでは JavaScriptCore で動かす）の包み方を、ネイティブの口を作り物にして確かめる：
//   ウェブの画面がつないでいる胸のセンサーを引き継ぐ・腰のスマホの値と位置が記録に入る・60秒ごとにファイルへ書く・終わりの言葉・変わった localStorage を返す。
// 見分けの正しさは ble.ts・runner.ts・session.ts のテストの受け持ち（同じものを動かすだけ）

describe('センサーランの計算（アプリの JavaScriptCore で動かすもの）', () => {
  afterEach(() => {
    vi.doUnmock('../runner')
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('胸を引き継いで走りを始め、値を記録し、終えると書き終えて __done を呼ぶ', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'], now: new Date('2026-12-02T10:00:00Z') })
    const files = new Map<string, string>()
    const done: string[] = []
    const store = new Map<string, string>([['rfc.sensorIds', '{}']])
    const changed: Record<string, string | null> = {}
    const ls = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
        changed[k] = v
      },
      removeItem: (k: string) => {
        store.delete(k)
        changed[k] = null
      },
    }
    vi.stubGlobal('localStorage', ls)
    vi.stubGlobal('__storage', { changed: () => changed })
    vi.stubGlobal('__write', (id: string, name: string, text: string) => (files.set(`${id}/${name}`, text), true))
    vi.stubGlobal('__done', (json: string) => done.push(json))
    // ネイティブ（BLEHub）の代わり：胸（2番）だけ、ウェブの画面がつないである
    const native = fakeNative([sensor(2), sensor(1)], { known: ['uuid-1', 'uuid-2'] })
    native.connected.add('uuid-2')
    vi.stubGlobal('__bt', (json: string) => native.transport.send(JSON.parse(json)))
    vi.stubGlobal('navigator', undefined)

    const core = await import('./core')
    const up = performance.now() / 1000
    const { logId } = core.start(JSON.stringify({ up, epochMs: Date.now(), level: 'intermediate' }))
    native.attach((globalThis as unknown as { __rfcBt: { recv: ShimBluetooth['recv'] } }).__rfcBt as unknown as ShimBluetooth)
    // 入れた代わりが ble.ts の見る navigator.bluetooth になっている
    expect((globalThis as unknown as { navigator: { bluetooth: { __rfcApp: boolean } } }).navigator.bluetooth.__rfcApp).toBe(true)
    expect(logId).toMatch(/^sensor-log-\d+$/)

    // 引き継ぎ（型番を読んで枠を決める）
    await vi.advanceTimersByTimeAsync(100)
    let s = core.step(false)!
    let hud = JSON.parse(s.hud)
    expect(hud.phase).not.toBe('connecting')
    expect(hud.nodes.find((n: { name: string }) => n.name === 'RFC-IMU-2').status).toBe('connected')
    expect(hud.nodes.find((n: { name: string }) => n.name === 'RFC-IMU-1').status).toBe('idle')

    // 70秒：胸から 50回/秒の通知（じっと立つ）、腰のスマホから 100回/秒、外の位置
    let seq = 0
    const said: string[] = []
    for (let k = 0; k < 70 * 10; k++) {
      const t = performance.now() / 1000
      for (let j = 0; j < 5; j++) native.notify('uuid-2', SERVICE, DATA, packet(seq++ & 0xffff, Math.round(t * 1000), [0, 0, 1]))
      const flat: number[] = []
      for (let j = 0; j < 10; j++) flat.push(t + j * 0.01, 0, -9.8, 0.1, 0.01, 0, 0)
      core.feed(flat)
      if (k % 10 === 0) core.gps(t, 2.8, 5, 30, 3)
      await vi.advanceTimersByTimeAsync(100)
      if (k % 3 === 0) said.push(...core.step(false)!.speak.map((x) => x.text))
    }
    hud = JSON.parse(core.step(false)!.hud)
    expect(hud.hz).toBeGreaterThan(90)
    expect(hud.gps).toBe('on')
    // 頭（1番）がつながっていないことを言い、立ち方を案内した
    expect(said.some((x) => x.includes('頭'))).toBe(true)
    expect(said.length).toBeGreaterThan(1)

    // 60秒で1つ目のかたまりと記録の頭を書いた
    expect(files.has(`${logId}/chunk-0`)).toBe(true)
    const chunk0 = JSON.parse(files.get(`${logId}/chunk-0`)!) as LogChunk
    expect(Object.keys(chunk0.data)).toContain('sensors.blocks')
    expect(Object.keys(chunk0.data)).toContain('sensors.waistRaw')

    core.setBelt(9)
    core.finish()
    await vi.advanceTimersByTimeAsync(100)
    expect(done.length).toBe(1)
    const d = JSON.parse(done[0])
    expect(d.logId).toBe(logId)
    expect(d.speak.map((x: { text: string }) => x.text).join()).toContain('おつかれさまでした')
    const meta = JSON.parse(files.get(`${logId}/meta`)!) as RunLog
    expect(meta.recording).toBe(false)
    expect(meta.mode).toBe('sensor')
    const ev = meta.events.map((e) => e[1])
    expect(ev).toContain('host:ios-app')
    expect(ev).toContain('waist: on')
    expect(ev).toContain('gps: on')
    expect(ev).toContain('belt:kmh 9')
    expect(ev.some((e) => e.startsWith('sensor:ble 自動: getDevices 1個'))).toBe(true)
    // ウェブの画面が書き戻す、変わった値（センサーの番号を覚えた）
    expect(JSON.parse(d.storage['rfc.sensorIds'])).toEqual({ 'uuid-2': 'RFC-IMU-2' })
  })
  it('腰スマホといっしょ（/lab/）：腰スマホの時計で記録だけ。区間の印が入り、声・ベルト・立ち方の案内はなく、震わせない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'], now: new Date('2026-12-02T10:00:00Z') })
    const files = new Map<string, string>()
    const done: string[] = []
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
    vi.stubGlobal('__storage', { changed: () => ({}) })
    vi.stubGlobal('__write', (id: string, name: string, text: string) => (files.set(`${id}/${name}`, text), true))
    vi.stubGlobal('__done', (json: string) => done.push(json))
    const native = fakeNative([sensor(2)], { known: ['uuid-2'] })
    native.connected.add('uuid-2')
    vi.stubGlobal('__bt', (json: string) => native.transport.send(JSON.parse(json)))
    vi.stubGlobal('navigator', undefined)
    // SensorRunner に渡した決め（震わせるか・声・心拍計）を見る
    const opts: SensorRunnerOptions[] = []
    vi.doMock('../runner', async (orig) => {
      const m = await orig<typeof import('../runner')>()
      class Spy extends m.SensorRunner {
        constructor(o: SensorRunnerOptions) {
          opts.push(o)
          super(o)
        }
      }
      return { ...m, SensorRunner: Spy }
    })

    const core = await import('./core')
    await vi.advanceTimersByTimeAsync(5000)
    // 腰スマホの走りは 3 秒前に始まった（その時計をそのまま使う）
    const up = performance.now() / 1000 - 3
    const epochMs = Date.now() - 3000
    const { logId } = core.start(JSON.stringify({ up, epochMs, level: 'intermediate', alongPhone: { haptic: false, heart: true } }))
    native.attach((globalThis as unknown as { __rfcBt: { recv: ShimBluetooth['recv'] } }).__rfcBt as unknown as ShimBluetooth)
    expect(logId).toBe(`sensor-log-${epochMs}`)
    await vi.advanceTimersByTimeAsync(100)
    expect(JSON.parse(core.step(false)!.hud).nodes.find((n: { name: string }) => n.name === 'RFC-IMU-2').status).toBe('connected')

    let seq = 0
    const said: string[] = []
    for (let k = 0; k < 20 * 10; k++) {
      const t = performance.now() / 1000
      for (let j = 0; j < 5; j++) native.notify('uuid-2', SERVICE, DATA, packet(seq++ & 0xffff, Math.round(t * 1000), [0, 0, 1]))
      if (k === 50) core.mark(up + 4.567, 'protocol:normal1:start')
      await vi.advanceTimersByTimeAsync(100)
      if (k % 3 === 0) said.push(...core.step(false)!.speak.map((x) => x.text))
    }
    core.mark(up + 22, 'protocol:normal1:stop')
    core.finish()
    await vi.advanceTimersByTimeAsync(100)
    expect(done.length).toBe(1)
    const d = JSON.parse(done[0])
    // 声は出さない（終わりの言葉も、腰スマホの側が言う）
    expect(said).toEqual([])
    expect(d.speak).toEqual([])
    const meta = JSON.parse(files.get(`${logId}/meta`)!) as RunLog
    expect(meta.clock).toEqual({ perfMs: up * 1000, epochMs })
    expect(meta.with).toBe('phone')
    const ev = meta.events.map((e) => e[1])
    expect(meta.events).toContainEqual([Math.round((up + 4.567) * 100) / 100, 'protocol:normal1:start'])
    expect(ev).toContain('protocol:normal1:stop')
    expect(ev).toContain('host:ios-app')
    expect(ev).not.toContain('phase:sensorRun')
    expect(ev.some((e) => e.startsWith('belt:'))).toBe(false)
    expect(ev.some((e) => e.startsWith('waist:'))).toBe(false)
    // ウェブの走る画面の答えつきの記録と同じ決め：震わせない・声なし・心拍計も記録
    expect(opts.length).toBe(1)
    expect(opts[0].haptic).toBe(false)
    expect(opts[0].say).toBeUndefined()
    expect(opts[0].heart).toBeDefined()
    expect(opts[0].gps).toBeUndefined()
    expect(opts[0].waist).toBeUndefined()
    // 震わせる書き込みはない
    expect(native.writes.filter((w) => w.chr === BUZZ)).toEqual([])
  })
})
