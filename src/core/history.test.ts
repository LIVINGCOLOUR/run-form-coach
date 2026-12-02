import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HISTORY_FORMAT, HISTORY_VERSION, importHistory, parseHistory, readHistoryText, type HistoryDeps } from './history'
import type { SendResult } from './upload/queue'

// 送る口は作り物にする（つながない）。送った名前を覚えておく
const sent: string[] = []
vi.mock('./upload/send', () => ({
  sendRun: async (pathname: string): Promise<SendResult> => {
    sent.push(pathname)
    return { ok: true, pathname }
  },
}))

const DAY = 86_400_000
const now = Date.now()
const cam = (n: number, extra: Record<string, unknown> = {}) => ({
  id: String(now - n * DAY),
  startedAt: now - n * DAY,
  durationSec: 600,
  samples: [],
  cues: [],
  strides: {},
  share: { good: 0.8, mid: 0.1, bad: 0.1 },
  quietHeldSec: 0,
  logId: `log-${now - n * DAY}`,
  ...extra,
})
const phone = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `phone-${now - n * DAY}`,
  mode: 'phone',
  startedAt: now - n * DAY,
  durationSec: 900,
  samples: [],
  cues: [],
  share: { good: 0.9, mid: 0.05, bad: 0.05 },
  quietHeldSec: 0,
  ref: null,
  mount: null,
  logId: `phone-log-${now - n * DAY}`,
  ...extra,
})
const sensorHead = (n: number) => ({ id: `sensor-log-${now - n * DAY}`, startedAt: now - n * DAY, mode: 'sensor', events: [], rows: [], chunks: { n: 3, paths: ['sensors.blocks'] }, sensors: { blocks: [] } })
const fileOf = (x: Record<string, unknown>) => JSON.stringify({ format: HISTORY_FORMAT, version: HISTORY_VERSION, exportedAt: now, camera: [], phone: [], sensor: [], ...x })

// 入れ物の作り物（storage.ts の IndexedDB の代わり）
const STORES = { cameraSessions: 'sessions', cameraLogs: 'logs', phoneSessions: 'phoneSessions', phoneLogs: 'phoneLogs', sensorLogs: 'sensorLogs' }
function fakeDb(marks: string[][] = [], order: string[] = []) {
  const db = new Map<string, Map<string, Record<string, unknown>>>(Object.values(STORES).map((s) => [s, new Map()]))
  const deps: HistoryDeps = {
    stores: STORES,
    keys: async (s) => [...db.get(s)!.keys()],
    addMissing: async (s, recs) => {
      order.push(`add:${s}`)
      let n = 0
      for (const r of recs) {
        if (db.get(s)!.has(r.id)) continue
        db.get(s)!.set(r.id, r)
        n++
      }
      return n
    },
    markImported: (ids) => {
      order.push('mark')
      marks.push(ids)
    },
  }
  return { db, deps }
}

describe('前の記録のファイルを読む（parseHistory・readHistoryText）', () => {
  it('JSON でない・形が違う・版が違うファイルは、わけを書いて断る', () => {
    expect(() => parseHistory('{not json')).toThrow('JSON ではありません')
    expect(() => parseHistory(JSON.stringify({ log: {}, session: {} }))).toThrow('前の記録のファイルではありません')
    expect(() => parseHistory(JSON.stringify([1, 2]))).toThrow('前の記録のファイルではありません')
    expect(() => parseHistory(fileOf({ version: 99 }))).toThrow('版が違います')
  })

  it('形の合わない記録は飛ばして数える（ほかの記録は読む）', () => {
    const p = parseHistory(
      fileOf({
        camera: [cam(1), { id: 'x' }, cam(2, { share: null }), cam(3, { startedAt: 'きのう' })],
        phone: [phone(1), phone(2, { mode: 'camera' })],
        sensor: [sensorHead(1), { id: 'sensor-log-1', startedAt: 1, mode: 'sensor' }],
        extra: 'ignored',
      }),
    )
    expect(p.file.camera.map((x) => x.id)).toEqual([cam(1).id])
    expect(p.file.phone).toHaveLength(1)
    expect(p.file.sensor).toHaveLength(1)
    expect(p.bad).toBe(5)
  })

  it('gzip のファイルも、ふつうの JSON のファイルも読める', async () => {
    const text = fileOf({ camera: [cam(1)] })
    expect(await readHistoryText(new Blob([gzipSync(Buffer.from(text))]))).toBe(text)
    expect(await readHistoryText(new Blob([text]))).toBe(text)
    // 壊れた gzip は読めない
    await expect(readHistoryText(new Blob([new Uint8Array([0x1f, 0x8b, 1, 2, 3])]))).rejects.toThrow()
  })
})

describe('前の記録を入れる（importHistory）', () => {
  it('同じ id がもうあれば入れない（上書きしない）。2回取り込んでも増えない。ファイルの中の重なりも1つだけ', async () => {
    const { db, deps } = fakeDb()
    db.get('sessions')!.set(cam(1).id, { ...cam(1), share: { good: 0.1, mid: 0, bad: 0.9 }, mine: true })
    const parsed = parseHistory(fileOf({ camera: [cam(1), cam(2), cam(2)], phone: [phone(1)], sensor: [sensorHead(1)] }))
    const r = await importHistory(parsed, deps, 123)
    expect(r.added).toEqual({ camera: 1, phone: 1, sensor: 1 })
    expect(r.skipped).toBe(2)
    expect(db.get('sessions')!.get(cam(1).id)).toMatchObject({ mine: true }) // 端末のものはそのまま
    expect(db.get('sessions')!.get(cam(2).id)).toMatchObject({ importedAt: 123 })
    // センサーの記録の頭は、かたまりを読みに行かない形にする
    expect(db.get('sensorLogs')!.get(sensorHead(1).id)!.chunks).toBeUndefined()
    const again = await importHistory(parsed, deps)
    expect(again.added).toEqual({ camera: 0, phone: 0, sensor: 0 })
    expect(again.skipped).toBe(5)
  })

  it('送らない印は、端末にもとの記録がないものだけに付ける。印は入れる前に付ける', async () => {
    const marks: string[][] = []
    const order: string[] = []
    const { db, deps } = fakeDb(marks, order)
    // カメラ版 cam(1) の調整用の記録は、この端末にある（ここで走った記録。送るべきもの）
    db.get('logs')!.set(cam(1).logId, { id: cam(1).logId })
    const parsed = parseHistory(fileOf({ camera: [cam(1), cam(2)], phone: [phone(1, { sensorLogId: sensorHead(1).id })], sensor: [sensorHead(1), sensorHead(2)] }))
    const r = await importHistory(parsed, deps)
    expect(r.marked.sort()).toEqual([`camera:${cam(2).logId}`, `phone:${phone(1).logId}`, `sensor:${sensorHead(1).id}`, `sensor:${sensorHead(2).id}`].sort())
    expect(order[0]).toBe('mark')
    expect(order.slice(1).every((x) => x.startsWith('add:'))).toBe(true)
  })
})

// localStorage の作り物（node には localStorage がない）
const ls = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => ls.get(k) ?? null,
  setItem: (k: string, v: string) => void ls.set(k, v),
  removeItem: (k: string) => void ls.delete(k),
}

describe('取り込んだ記録は Mac へ送り直さない（uploads.ts）', () => {
  beforeEach(() => {
    ls.clear()
    sent.length = 0
    vi.stubGlobal('localStorage', fakeStorage)
    vi.stubGlobal('location', { pathname: '/lab/' }) // テスト用のページ：既定の鍵で送り、開いたときに直近14日を入れる
  })
  afterEach(() => vi.unstubAllGlobals())

  it('/lab/ を開いても、取り込んだ記録（直近14日のものも）は順番待ちに入れず、送らない。ここで走った記録は送る', async () => {
    vi.resetModules()
    const u = await import('./upload/uploads')
    const { db, deps } = fakeDb()
    deps.markImported = u.markImported
    // 端末の入れ物：ここで走ったセンサーの記録が1本（取り込みの前からある）
    const own = { id: `sensor-log-${now - 3 * DAY + 1}`, startedAt: now - 3 * DAY + 1 }
    db.get('sensorLogs')!.set(own.id, own)
    await importHistory(parseHistory(fileOf({ camera: [cam(2)], phone: [phone(1, { sensorLogId: sensorHead(1).id })], sensor: [sensorHead(1), sensorHead(5)] })), deps)
    // 送るしくみの入り口（App.tsx と同じ形）。一覧は入れ物にある id
    const list = (store: string) => async () => [...db.get(store)!.values()].map((x) => ({ logId: String(x.id), startedAt: Number(x.startedAt) }))
    const payload = (id: string) => Promise.resolve({ name: `${id}.json`, data: { id } })
    const removed: string[] = []
    u.registerUploadSource('sensor', payload, list('sensorLogs'), async (id) => void removed.push(id))
    // カメラ版・腰スマホは、取り込んだ記録の中身を持たない（もし一覧に出ても送らないことを確かめる）
    u.registerUploadSource('camera', payload, async () => [{ logId: cam(2).logId, startedAt: cam(2).startedAt }])
    u.registerUploadSource('phone', payload, async () => [{ logId: phone(1).logId, startedAt: phone(1).startedAt }])
    await u.backfillUploads(now)
    await u.flushUploads()
    expect(u.uploadView().list.map((e) => e.id)).toEqual([`sensor:${own.id}`])
    expect(sent).toEqual([`runs/sensor/${own.id}_${own.id}.json.gz`])
    // 走り終わりと同じ入れ方・結果の画面の「この記録を送る」でも、取り込んだ記録は入れない
    u.queueUpload('camera', cam(2).logId, cam(2).startedAt)
    u.queueUpload('sensor', sensorHead(1).id, sensorHead(1).startedAt)
    expect(u.uploadView().list.map((e) => e.id)).toEqual([`sensor:${own.id}`])
    await u.flushUploads(true)
    expect(sent).toHaveLength(1)
    expect(u.isImported('camera', cam(2).logId)).toBe(true)
    expect(u.isImported('sensor', own.id)).toBe(false)
    // 端末に残す数を数えるときも、取り込んだ記録は数えず、消さない
    await u.pruneSentLogs()
    expect(removed).toEqual([])
  })

  it('順番待ちに前から入っていた取り込みの記録も、中身を読まずに片付ける', async () => {
    ls.set('rfc.uploads', JSON.stringify([{ id: 'camera:log-x', kind: 'camera', logId: 'log-x', startedAt: now, state: 'waiting', tries: 0 }]))
    vi.resetModules()
    const u = await import('./upload/uploads')
    const load = vi.fn(async (id: string) => ({ name: 'x.json', data: { id } }))
    u.registerUploadSource('camera', load)
    u.markImported(['camera:log-x'])
    await u.flushUploads(true)
    expect(load).not.toHaveBeenCalled()
    expect(sent).toEqual([])
    expect(u.findUpload('camera', 'log-x')?.state).toBe('gone')
  })
})
