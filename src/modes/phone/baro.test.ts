import { describe, expect, it } from 'vitest'
import { PHONE_BARO_COLUMNS } from './log'
import { baroPoints, baroRise, baroTable } from './baro'

// Mac の採点の、気圧計の高さの区間ごとの変わり（baro.ts）

const T0 = 1_790_000_000_000
// 1秒に1つ。0〜60秒は平ら（0 m）、60〜120秒で 0.05 m/秒ずつ上る（60秒で 3 m）
const rows = Array.from({ length: 121 }, (_, i) => [i, T0 + i * 1000, i <= 60 ? 0 : (i - 60) * 0.05, 101])
const log = { baroColumns: PHONE_BARO_COLUMNS, baro: rows }

describe('気圧計の高さ（baro.ts）', () => {
  it('区間の終わりと始めの高さの差を出す（上りがプラス）。値がなければ null', () => {
    const ps = baroPoints(log)
    expect(ps.length).toBe(121)
    expect(baroRise(ps, T0, T0 + 60_000)).toBeCloseTo(0)
    // 始めの5秒（60〜64秒）の真ん中は 62秒＝0.1 m、終わりの5秒（115〜119秒）の真ん中は 117秒＝2.85 m
    expect(baroRise(ps, T0 + 60_000, T0 + 120_000)).toBeCloseTo(2.75)
    expect(baroRise(ps, T0 + 500_000, T0 + 560_000)).toBeNull()
  })

  it('表：気圧計の値のない記録は何も出さない。ある記録は区間ごとの行を出す', () => {
    expect(baroTable({}, [{ name: 'a', start: T0, end: T0 + 1000 }])).toEqual([])
    const t = baroTable(log, [{ name: 'ふつう', start: T0, end: T0 + 60_000 }, { name: '坂', start: T0 + 60_000, end: T0 + 120_000 }])
    expect(t).toContain('| ふつう | +0.0 | 60 |')
    expect(t.join('\n')).toMatch(/\| 坂 \| \+2\.[78] \| 60 \|/)
    expect(t.join('\n')).toMatch(/高さの幅は 3\.0 m/)
  })
})
