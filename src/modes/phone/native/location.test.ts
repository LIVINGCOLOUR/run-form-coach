import { describe, expect, it } from 'vitest'
import { PHRASES } from '../../../core/phrases'
import { demoRun } from '../simulate'
import { NativeRun, type NativeHost, type NativeStart } from './core'

// 位置情報の許可がないと、速さが分からず何も判定しない。画面の知らせはポーチの中では見えないので、走り出す前に声でも言う（2026-12-29）
const UP0 = 5000 // アプリを開いてからの秒
const start = (o: Partial<NativeStart> = {}) => new NativeRun({ where: 'outdoor', up: UP0, epochMs: 1_790_000_000_000, userAgent: 'test', ...o })

// from 秒より後から to 秒までの見回り（1/4秒ごと）。返すのは、位置情報の知らせを言った秒と音声の id
function go(nr: NativeRun, from: number, to: number, host: Partial<NativeHost>, each: (sec: number) => void = () => {}) {
  const said: { sec: number; id: string | null }[] = []
  for (let k = from * 4 + 1; k <= to * 4; k++) {
    each(k / 4)
    const s = nr.step(UP0 + k / 4, { tone: false, tempo: null, gpsError: null, ...host })
    for (const x of s.speak) if (x.text === PHRASES.phoneNoLocation) said.push({ sec: k / 4, id: x.id })
  }
  return said
}

describe('位置情報の許可がないときの声', () => {
  it('始めてすぐ1回だけ言い、記録にも残す。音声のファイルもある', () => {
    const nr = start()
    expect(go(nr, 0, 60, { gpsError: 1 })).toEqual([{ sec: 0.25, id: 'phoneNoLocation' }])
    expect(nr.run.log.events.filter(([, e]) => e === PHRASES.phoneNoLocation)).toHaveLength(1)
    expect(Object.keys(import.meta.glob('../../../../public/voices/female/*.m4a'))).toContain('../../../../public/voices/female/phoneNoLocation.m4a')
  })

  it('許可の画面で「許可しない」を押したときは、そのとき言う', () => {
    const nr = start()
    expect(go(nr, 0, 3, {})).toEqual([])
    expect(go(nr, 3, 6, { gpsError: 1 })).toEqual([{ sec: 3.25, id: 'phoneNoLocation' }])
  })

  it('許可があるとき・電波が弱くて取れないだけのときは言わない', () => {
    expect(go(start(), 0, 60, {})).toEqual([])
    expect(go(start(), 0, 60, { gpsError: 2 })).toEqual([])
  })

  it('速さを使わない走り（トレッドミル・模擬データ）と、テスト用の走りでは言わない', () => {
    expect(go(start({ where: 'treadmill' }), 0, 60, { gpsError: 1 })).toEqual([])
    expect(go(start({ sim: 1 }), 0, 60, { gpsError: 1 })).toEqual([])
    expect(go(start({ kind: { kind: 'drill', drill: { version: 'lab', extra: false } } }), 0, 60, { gpsError: 1 })).toEqual([])
  })

  it('走り出したあとは言わない', () => {
    const nr = start()
    const data = demoRun()
    let i = 0
    go(nr, 0, 40, {}, (sec) => {
      const flat: number[] = []
      for (; i < data.length && data[i].t <= sec; i++) flat.push(UP0 + data[i].t, data[i].ax, data[i].ay, data[i].az, data[i].gx ?? 0, data[i].gy ?? 0, data[i].gz ?? 0)
      nr.feed(flat)
    })
    expect(nr.run.coach.state).toBe('running')
    expect(go(nr, 40, 41, { gpsError: 1 })).toEqual([])
  })
})
