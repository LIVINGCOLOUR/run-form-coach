import { afterEach, describe, expect, it, vi } from 'vitest'
import { SensorHub } from '../ble'
import { HeartMonitor } from '../heart'
import { SLOTS } from '../params'
import { installBtShim, normUuid } from './btShim'
import { BUZZ, DATA, fakeNative, HR, HRM, SERVICE, sensor, packet, type FakePeripheral } from './fakeBle'

// アプリの中の navigator.bluetooth の代わり（btShim.ts）を、ネイティブ（BLEHub.swift）と同じやりとりをする作り物の相手で確かめる。
// ble.ts・heart.ts を変えずに、つなぐ・型番で枠を決める・値が届く・震わせる・切れたらつなぎ直す、が通るか。
// 作り物の相手は BLEHub.swift の決まりを写したもの（つなぐと、サービスごとのキャラクタリスティックの一覧を返す・番号は 128 ビットの小文字）。
// ネイティブの側そのものは、ここでは確かめられない（実機で本人が確かめる）

function setup(all: FakePeripheral[], o: Parameters<typeof fakeNative>[1] = {}, shim: { connectedOnly?: boolean } = {}) {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
  const native = fakeNative(all, o)
  const scope: Record<string, unknown> = { navigator: {} }
  const bt = installBtShim(scope, native.transport, shim)
  native.attach(bt)
  vi.stubGlobal('navigator', scope.navigator)
  return { native, bt, scope, store }
}

describe('アプリの中の navigator.bluetooth（btShim）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('番号は 128 ビットの小文字にそろえる', () => {
    expect(normUuid(0xffe0)).toBe('0000ffe0-0000-1000-8000-00805f9b34fb')
    expect(normUuid('FFE1')).toBe('0000ffe1-0000-1000-8000-00805f9b34fb')
    expect(normUuid('0000FFE2-0000-1000-8000-00805F9B34FB')).toBe('0000ffe2-0000-1000-8000-00805f9b34fb')
  })

  it('入れると navigator.bluetooth と受け口（__rfcBt）ができる', () => {
    const { scope } = setup([])
    expect((scope.navigator as { bluetooth: { __rfcApp: boolean } }).bluetooth.__rfcApp).toBe(true)
    expect(typeof (scope.__rfcBt as { recv: unknown }).recv).toBe('function')
  })

  it('ble.ts の「つなぐ」：選ぶ画面で選んだ AdaDFU の機器を、型番で4番の枠につなぎ、値を受け、震わせる', async () => {
    const { native } = setup([sensor(4)], { pick: () => 'uuid-4' })
    const hub = new SensorHub()
    const wrist = SLOTS.findIndex((s) => s.name === 'RFC-IMU-4')
    await hub.connect(wrist)
    expect(hub.snapshot()[wrist]).toMatchObject({ status: 'connected', fw: '2026-11-05.2', battery: 3.856, canBuzz: true })
    expect(native.subs.has(`uuid-4|${SERVICE}|${DATA}`)).toBe(true)
    // 値が届く
    const got: number[] = []
    hub.onPacket((node, _t, p) => got.push(node, p.samples.length, Math.round(p.samples[0].a[0] * 1000)))
    native.notify('uuid-4', SERVICE, DATA, packet(1, 1000))
    expect(got).toEqual([wrist, 1, 999]) // 4096 × 0.000244 g
    // 震わせる（返事なしで書く）
    expect(await hub.buzz(SLOTS[wrist].place, 3, 120)).toBe(true)
    expect(native.writes).toEqual([{ id: 'uuid-4', chr: BUZZ, data: [3, 12], response: false }])
  })

  it('まとめてつなぐ：覚えている機器（getDevices）は選ぶ画面なしで全部つなぐ', async () => {
    const named = SLOTS.filter((s) => s.name).map((s) => Number(s.name!.split('-')[2]))
    const request = vi.fn(() => null)
    const { native } = setup(named.map((n) => sensor(n)), { known: named.map((n) => `uuid-${n}`), pick: request })
    const hub = new SensorHub()
    await hub.connectAll()
    for (const s of SLOTS.filter((x) => x.name)) expect(hub.snapshot().find((v) => v.name === s.name)!.status).toBe('connected')
    expect(request).not.toHaveBeenCalled()
    expect(native.connected.size).toBe(named.length)
  })

  it('画面の外の走り（connectedOnly）：つながっている機器だけを返し、型番を読んで枠を決める', async () => {
    const { native } = setup([sensor(2), sensor(1)], { known: ['uuid-1', 'uuid-2'] }, { connectedOnly: true })
    native.connected.add('uuid-2') // 胸だけ、ウェブの画面がつないでいる
    const hub = new SensorHub()
    await hub.restore()
    const chest = SLOTS.findIndex((s) => s.name === 'RFC-IMU-2')
    const head = SLOTS.findIndex((s) => s.name === 'RFC-IMU-1')
    expect(hub.snapshot()[chest].status).toBe('connected')
    expect(hub.snapshot()[head].status).toBe('idle')
  })

  it('使っている途中で切れたら、押さずにつなぎ直す（ble.ts の dropped → open）', async () => {
    vi.useFakeTimers()
    const { native } = setup([sensor(2)], { pick: () => 'uuid-2' })
    const hub = new SensorHub()
    const chest = SLOTS.findIndex((s) => s.name === 'RFC-IMU-2')
    await hub.connect(chest)
    expect(hub.snapshot()[chest].status).toBe('connected')
    native.drop('uuid-2')
    expect(hub.snapshot()[chest].status).toBe('lost')
    await vi.advanceTimersByTimeAsync(3500)
    expect(hub.snapshot()[chest].status).toBe('connected')
    expect(native.connected.has('uuid-2')).toBe(true)
  })

  it('選ばずに閉じたら NotFoundError（ble.ts は「見つからないか、選ばずに閉じました」）', async () => {
    setup([sensor(4)], { pick: () => null })
    const hub = new SensorHub()
    const wrist = SLOTS.findIndex((s) => s.name === 'RFC-IMU-4')
    await hub.connect(wrist)
    expect(hub.snapshot()[wrist].status).toBe('error')
    expect(hub.snapshot()[wrist].message).toContain('選ばずに閉じました')
  })

  it('ない番号のサービスは NotFoundError で断る', async () => {
    const { bt } = setup([sensor(4)], { pick: () => 'uuid-4' })
    const d = await bt.requestDevice({ filters: [{ services: [SERVICE] }] })
    await d.gatt.connect()
    await expect(d.gatt.getPrimaryService(HR)).rejects.toMatchObject({ name: 'NotFoundError' })
    const s = await d.gatt.getPrimaryService(SERVICE)
    await expect(s.getCharacteristic(0x2a37)).rejects.toMatchObject({ name: 'NotFoundError' })
  })

  it('heart.ts の心拍計：選んでつなぎ、心拍を受ける', async () => {
    const hrm: FakePeripheral = { id: 'uuid-hr', name: 'Charge 6', services: { [HR]: [HRM] }, values: {} }
    const { native } = setup([hrm], { pick: () => 'uuid-hr' })
    const h = new HeartMonitor()
    expect(h.supported).toBe(true)
    await h.connect()
    expect(h.snapshot().status).toBe('connected')
    const got: number[] = []
    h.onReading((r) => got.push(r.bpm))
    native.notify('uuid-hr', HR, HRM, [0x00, 142])
    expect(got).toEqual([142])
  })

  it('返事のない頼みは、待つ長さで NetworkError にする', async () => {
    vi.useFakeTimers()
    const scope: Record<string, unknown> = { navigator: {} }
    const bt = installBtShim(scope, { send: () => {} }, { timeoutMs: 1000 })
    const p = bt.getDevices()
    const check = expect(p).rejects.toMatchObject({ name: 'NetworkError' })
    await vi.advanceTimersByTimeAsync(1100)
    await check
  })
})
