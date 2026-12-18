import { describe, expect, it } from 'vitest'
import { assembleLog, type LogChunk } from '../../../core/logChunks'
import { PHONE_BARO_COLUMNS, type PhoneLog } from '../log'
import { PhoneRun } from '../session'
import * as RFC from './core'
import { NativeRun } from './core'

// iPhone アプリの気圧計（RunEngine.swift の CMAltimeter）の値を、腰スマホの計算（native/core.ts）が記録に残すか。記録だけ（2026-12-18）

const UP0 = 5000 // アプリを開いてからの秒
const EPOCH = 1_790_000_000_000

const nativeRun = (o: { sim?: number } = {}) => new NativeRun({ where: 'outdoor', up: UP0, epochMs: EPOCH, userAgent: 'test', ...o })

describe('気圧計の記録（native/core.ts の baro）', () => {
  it('受け取った値を、列の名前・丸め・ふつうの時刻つきで1行ずつ残す', () => {
    const nr = nativeRun()
    nr.baro(UP0 + 1.23456, 0.123456, 101.23456789)
    nr.baro(UP0 + 2.5, -1.5, 101.25)
    const log = nr.run.log
    expect(log.baroColumns).toEqual(PHONE_BARO_COLUMNS)
    expect(log.baro!.length).toBe(2)
    expect(log.baro![0][0]).toBeCloseTo(UP0 + 1.235, 6)
    expect(log.baro![0].slice(1)).toEqual([EPOCH + 1235, 0.12, 101.2346])
    expect(log.baro![1]).toEqual([UP0 + 2.5, EPOCH + 2500, -1.5, 101.25])
  })

  it('値が来なかった走り・ウェブの走り・模擬データの走り・終えたあとは、baro の行がない', () => {
    expect(nativeRun().run.log.baro).toBeUndefined()
    expect(new PhoneRun({ perfMs: 0, epochMs: EPOCH }, { userAgent: 'test', intervalMs: null }, 'outdoor').log.baro).toBeUndefined()
    const sim = nativeRun({ sim: 10 })
    sim.baro(UP0 + 1, 0, 101)
    expect(sim.run.log.baro).toBeUndefined()
    const done = nativeRun()
    done.finish(UP0 + 1)
    done.baro(UP0 + 2, 0, 101)
    expect(done.run.log.baro).toBeUndefined()
  })

  it('60秒ごとのかたまりに分けても、つなぎ直すと全部の行が順にそろう。書けなかったかたまりは戻す', async () => {
    const nr = nativeRun()
    const chunks: LogChunk[] = []
    const want: number[] = []
    for (let k = 0; k < 6; k++) {
      for (let i = 0; i < 3; i++) {
        const t = UP0 + k * 60 + i
        nr.baro(t, k + i / 10, 101)
        want.push(Math.round(t * 1000) / 1000)
      }
      const c = nr.chunk()
      if (k === 2) {
        nr.chunkFailed() // 書けなかった：次のかたまりにもう一度入る
        continue
      }
      expect(c.chunk!.data.baro.length).toBeGreaterThan(0)
      chunks.push(structuredClone(c.chunk!))
    }
    nr.baro(UP0 + 400, 9, 101)
    want.push(UP0 + 400)
    const f = nr.finish(UP0 + 401)
    chunks.push(structuredClone(f.chunk!))
    expect(f.meta.chunks!.paths).toContain('baro')
    const byN = new Map(chunks.map((c) => [c.n, c]))
    const log = await assembleLog(structuredClone(f.meta) as PhoneLog, async (n) => byN.get(n))
    expect(log.baro!.map((r) => r[0])).toEqual(want)
    expect(log.baroColumns).toEqual(PHONE_BARO_COLUMNS)
  })

  it('ネイティブから呼ぶ口（グローバルの RFC.baro）から、走りの記録に届く', () => {
    RFC.start(JSON.stringify({ where: 'treadmill', up: UP0, epochMs: EPOCH, userAgent: 'test' }))
    RFC.baro(UP0 + 1, 0.5, 101.3)
    const r = RFC.finish(UP0 + 2)!
    const chunk = JSON.parse(r.chunk!) as LogChunk
    expect(chunk.data.baro).toEqual([[UP0 + 1, EPOCH + 1000, 0.5, 101.3]])
    expect((JSON.parse(r.meta) as PhoneLog).baroColumns).toEqual(PHONE_BARO_COLUMNS)
  })
})
