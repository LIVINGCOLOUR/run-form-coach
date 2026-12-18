import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneLogRecorder, phoneWearNote, phoneWearOf } from './log'
import { loadPhoneWear, savePhoneWear } from './storage'
import { NativeRun } from './native/core'
import { startNativeRun } from './native/bridge'

// スマホの位置（腰の前か後ろか）の設定：端末に覚え、走るたびに記録に残す（ウェブの道は screens/PhoneLive.tsx、アプリの道は native/bridge.ts → native/core.ts）

// アプリの側への頼み（core/appHost.ts）の作り物：start に渡した値を覚える
const calls: { cmd: string; args: Record<string, unknown> }[] = []
vi.mock('../../core/appHost', () => ({
  nativeHost: () => null,
  nativeHooks: () => null,
  onNative: () => () => {},
  nativeCall: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args })
    return null
  },
}))

// localStorage の作り物（node には localStorage がない）
const ls = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => ls.get(k) ?? null,
  setItem: (k: string, v: string) => void ls.set(k, v),
  removeItem: (k: string) => void ls.delete(k),
}
beforeEach(() => {
  ls.clear()
  calls.length = 0
  vi.stubGlobal('localStorage', fakeStorage)
})
afterEach(() => vi.unstubAllGlobals())

const EPOCH = 1_790_000_000_000

describe('スマホの位置を端末に覚える（storage.ts）', () => {
  it('選んでいなければ前。後ろを選ぶと後ろ、前に戻すと前', () => {
    expect(loadPhoneWear()).toBe('front')
    savePhoneWear('back')
    expect(loadPhoneWear()).toBe('back')
    savePhoneWear('front')
    expect(loadPhoneWear()).toBe('front')
  })

  it('知らない値・localStorage が使えない環境では前', () => {
    ls.set('rfc.phoneWear', 'side')
    expect(loadPhoneWear()).toBe('front')
    vi.stubGlobal('localStorage', undefined)
    expect(loadPhoneWear()).toBe('front')
    expect(() => savePhoneWear('back')).not.toThrow()
  })
})

describe('スマホの位置を記録に残す（log.ts の wear）', () => {
  it('記録の既定は前。印のない前の記録も前として読む', () => {
    const rec = new PhoneLogRecorder({ perfMs: 0, epochMs: EPOCH }, { userAgent: 'test', intervalMs: 16 }, 'outdoor')
    expect(rec.log.wear).toBe('front')
    expect(phoneWearOf({})).toBe('front')
    expect(phoneWearOf({ wear: 'back' })).toBe('back')
    expect(phoneWearNote({})).toBe('')
    expect(phoneWearNote({ wear: 'back' })).toMatch('後ろ')
  })

  it('アプリの中の計算：始める値の wear を記録に入れる。なければ前', () => {
    const back = new NativeRun({ where: 'outdoor', up: 10, epochMs: EPOCH, userAgent: 'test', wear: 'back' })
    expect(back.run.log.wear).toBe('back')
    const none = new NativeRun({ where: 'treadmill', up: 10, epochMs: EPOCH, userAgent: 'test' })
    expect(none.run.log.wear).toBe('front')
  })

  it('アプリで走るとき：ウェブの画面は、設定の位置をアプリの側へ渡す', async () => {
    const run = () => startNativeRun({ where: 'outdoor', onHud: () => {}, finishRef: { current: () => {} }, onDone: () => {} })
    run()()
    savePhoneWear('back')
    run()()
    await Promise.resolve()
    const starts = calls.filter((c) => c.cmd === 'start').map((c) => c.args.wear)
    expect(starts).toEqual(['front', 'back'])
  })
})
