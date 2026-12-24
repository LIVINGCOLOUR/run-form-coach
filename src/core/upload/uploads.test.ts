import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SendResult } from './queue'

// 送る口は作り物にする（つながない）。送った名前と鍵を覚えておく
const sent: { pathname: string; key: string }[] = []
vi.mock('./send', () => ({
  sendRun: async (pathname: string, _p: unknown, key: string): Promise<SendResult> => {
    sent.push({ pathname, key })
    return { ok: true, pathname }
  },
}))

// localStorage の作り物（node には localStorage がない）
const store = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
}

// 記録を送るしくみは端末の中に状態を持つので、テストごとに読み込み直す
const load = async () => {
  vi.resetModules()
  return import('./uploads')
}
const payload = (id: string) => async () => ({ name: 'rfc-phone-20261013-0712.json', data: { id } })

describe('記録を送るしくみ（uploads）', () => {
  beforeEach(() => {
    store.clear()
    sent.length = 0
    vi.stubGlobal('localStorage', fakeStorage)
    // テスト期間の既定の鍵は、テスト用のページ（/lab/）だけで使う。ほかのテストは /lab/ で開いたとして動かす
    vi.stubGlobal('location', { pathname: '/lab/' })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('ふつうのアプリ（/）では既定の鍵を使わず、走り終わった記録も送らない（手で入れた鍵があれば送る）', async () => {
    vi.stubGlobal('location', { pathname: '/' })
    const u = await load()
    expect(u.getUploadKey()).toBeNull()
    u.registerUploadSource('phone', payload('a'))
    u.queueUpload('phone', 'log-a', Date.UTC(2026, 10, 19))
    await u.flushUploads(true)
    expect(sent).toEqual([])
    expect(u.uploadView().list).toEqual([])
    u.setUploadKey('mine')
    expect(u.getUploadKey()).toBe('mine')
  })

  it('ふつうのアプリでも、検証用の全コマ記録（?full=1）で開いたときは既定の鍵で送る', async () => {
    vi.stubGlobal('location', { pathname: '/', search: '?full=1' })
    const u = await load()
    expect(u.getUploadKey()).toBe(u.TEST_UPLOAD_KEY)
  })

  it('開発用の iPhone アプリ（__rfcApp.lab が true）は、ふつうのページ（/）でも既定の鍵で送る。App Store に出すアプリ（false）は送らない', async () => {
    vi.stubGlobal('location', { pathname: '/' })
    vi.stubGlobal('window', { __rfcApp: { lab: true } })
    expect((await load()).getUploadKey()).toBe('run')
    vi.stubGlobal('window', { __rfcApp: { lab: false } })
    expect((await load()).getUploadKey()).toBeNull()
  })

  it('App Store に出すアプリ（__rfcApp.lab が false）は、手で入れた鍵があっても・?full=1 でも、順番待ちに入れず送らない', async () => {
    vi.stubGlobal('location', { pathname: '/', search: '?full=1' })
    vi.stubGlobal('window', { __rfcApp: { lab: false } })
    store.set('rfc.uploadKey', JSON.stringify('mine')) // 開発用のアプリで入れた鍵が残っていても
    const u = await load()
    expect(u.getUploadKey()).toBeNull()
    u.registerUploadSource('phone', payload('a'), async () => [{ logId: 'log-old', startedAt: Date.UTC(2026, 11, 18) }])
    u.queueUpload('phone', 'log-a', Date.UTC(2026, 11, 19))
    await u.backfillUploads()
    await u.flushUploads(true)
    expect(sent).toEqual([])
    expect(u.uploadView()).toMatchObject({ list: [], hasKey: false })
  })

  it('鍵を入れていなければテスト期間の既定の鍵を使い、手で入れた鍵があればそちらを使う', async () => {
    const u = await load()
    expect(u.TEST_UPLOAD_KEY).toBe('run')
    expect(u.getUploadKey()).toBe(u.TEST_UPLOAD_KEY)
    expect(u.uploadView()).toMatchObject({ hasKey: false }) // 画面へ知らせる前
    u.setUploadKey(' mine ')
    expect(u.getUploadKey()).toBe('mine')
    expect(u.uploadView()).toMatchObject({ hasKey: true, manualKey: true })
    u.setUploadKey('')
    expect(u.getUploadKey()).toBe(u.TEST_UPLOAD_KEY)
    expect(u.uploadView()).toMatchObject({ hasKey: true, manualKey: false })
  })

  it('鍵を入れていない端末でも、走り終わった記録を既定の鍵で送る', async () => {
    const u = await load()
    u.registerUploadSource('phone', (id) => payload(id)())
    u.queueUpload('phone', 'phone-log-1', 1)
    await u.flushUploads()
    expect(sent).toEqual([{ pathname: 'runs/phone/rfc-phone-20261013-0712_phone-log-1.json.gz', key: 'run' }])
    expect(u.findUpload('phone', 'phone-log-1')?.state).toBe('sent')
  })

  it('送っている途中に入れたものも、いまの分が終わったら続けて送る', async () => {
    const u = await load()
    let release = () => {}
    const held = new Promise<void>((r) => (release = r))
    u.registerUploadSource('phone', async (id) => (await held, payload(id)()))
    u.registerUploadSource('effort', (id) => payload(id)())
    u.queueUpload('phone', 'phone-log-1', 1)
    u.queueUpload('effort', 'phone-log-1-e2', 1)
    release()
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    expect(u.findUpload('effort', 'phone-log-1-e2')?.state).toBe('sent')
  })

  it('開いたとき、端末に残っていて順番待ちにない記録を入れて送る。送れたものは送り直さない', async () => {
    const now = Date.now()
    // 前に送れた記録が1件ある
    store.set('rfc.uploads', JSON.stringify([{ id: 'camera:log-sent', kind: 'camera', logId: 'log-sent', startedAt: now - 2 * 86_400_000, state: 'sent', tries: 0, sentAt: now }]))
    const u = await load()
    u.registerUploadSource('camera', (id) => payload(id)(), async () => [
      { logId: 'log-sent', startedAt: now - 2 * 86_400_000 },
      { logId: 'log-new', startedAt: now - 86_400_000 },
      { logId: 'log-old', startedAt: now - 30 * 86_400_000 },
    ])
    u.registerUploadSource('phone', (id) => payload(id)(), async () => {
      throw new Error('読めない')
    })
    await u.backfillUploads(now)
    expect(u.uploadView().list.map((e) => [e.id, e.state])).toEqual([
      ['camera:log-sent', 'sent'],
      ['camera:log-new', 'waiting'],
    ])
    await u.flushUploads()
    expect(sent.map((s) => s.pathname)).toEqual(['runs/camera/rfc-phone-20261013-0712_log-new.json.gz'])
    // もう一度開いても、何も送らない
    await u.backfillUploads(now)
    await u.flushUploads()
    expect(sent).toHaveLength(1)
  })

  it('端末に残すのは新しい KEEP_RUNS 本。それより古いものは、送れたものだけ消す（送れていないものは消さない）', async () => {
    const now = Date.now()
    const u = await load()
    expect(u.KEEP_RUNS).toBe(20)
    // カメラ版 15本・センサー 10本（合わせて25本）。いちばん古い5本のうち、送れたのは3本
    const cam = Array.from({ length: 15 }, (_, i) => ({ logId: `log-${i}`, startedAt: now - (40 - i) * 3600_000 }))
    const sen = Array.from({ length: 10 }, (_, i) => ({ logId: `sensor-log-${i}`, startedAt: now - (10 - i) * 3600_000 }))
    const list = cam.map((l, i) => ({ id: `camera:${l.logId}`, kind: 'camera', logId: l.logId, startedAt: l.startedAt, state: i === 1 ? 'waiting' : 'sent', tries: 0 }))
    store.set('rfc.uploads', JSON.stringify(list.filter((e) => e.logId !== 'log-3'))) // log-3 は順番待ちにない（送ったか分からない）
    const removed: string[] = []
    const local = new Map([...cam.map((l) => [l.logId, l] as const), ...sen.map((l) => [l.logId, l] as const)])
    u.registerUploadSource('camera', (id) => payload(id)(), async () => cam.filter((l) => local.has(l.logId)), async (id) => {
      removed.push(id)
      local.delete(id)
    })
    u.registerUploadSource('sensor', (id) => payload(id)(), async () => sen.filter((l) => local.has(l.logId)), async (id) => {
      removed.push(id)
      local.delete(id)
    })
    await u.pruneSentLogs()
    // 古い5本：log-0（送れた）・log-1（待っている）・log-2（送れた）・log-3（順番待ちにない）・log-4（送れた）
    expect(removed.sort()).toEqual(['log-0', 'log-2', 'log-4'])
    expect(local.size).toBe(22)
    // もう一度呼んでも、送れていないものは消さない
    await u.pruneSentLogs()
    expect(removed).toHaveLength(3)
  })
})
