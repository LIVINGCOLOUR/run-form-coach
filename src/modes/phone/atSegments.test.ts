import { describe, expect, it } from 'vitest'
import { SPEED_GATES } from './speed'
import { AT_DEFAULT_SEC, AT_LOCAL_SEC, AT_TRIM_SEC, atReport, atSeconds, atWarnings, cutAt, parseAt, parseClock } from './atSegments'
import { MOTION_AXES } from './axes'
import { PHONE_BARO_COLUMNS, PHONE_RAW_COLUMNS, PHONE_SECOND_COLUMNS } from './log'

// 時刻は、テストを動かす Mac の時刻の決まりで作る（atSegments.ts も同じ決まりで読むので、どの時刻の決まりでも同じ結果になる）
const at = (d: number, h: number, m: number, s = 0) => new Date(2026, 11, d, h, m, s).getTime()

// 1秒ごとの行だけの記録（生の値はなし）。judged：その秒の vCadence を出すか。gate：GPS で止めた理由の番号
function fakeLog(from: number, sec: number, o: { judged?: (i: number) => boolean; gate?: (i: number) => number | null; cadence?: (i: number) => number | null; mount?: (i: number) => number; speed?: (i: number) => number } = {}) {
  const C = PHONE_SECOND_COLUMNS as readonly string[]
  const seconds = Array.from({ length: sec }, (_, i) => {
    const r: (number | null)[] = C.map(() => null)
    r[C.indexOf('t')] = i
    r[C.indexOf('wallMs')] = from + i * 1000
    r[C.indexOf('cadence')] = o.cadence ? o.cadence(i) : 170
    r[C.indexOf('vCadence')] = (o.judged?.(i) ?? true) ? 0 : null
    r[C.indexOf('gate')] = o.gate ? o.gate(i) : 0
    r[C.indexOf('mount')] = o.mount ? o.mount(i) : 0
    r[C.indexOf('speed')] = o.speed ? o.speed(i) : 2.5
    return r
  })
  return {
    id: 'test', mode: 'phone', startedAt: from, clock: { perfMs: 0, epochMs: from }, device: { userAgent: 'test', intervalMs: 16, gyro: false },
    where: 'outdoor', motion: { axes: MOTION_AXES, accSign: 1 }, units: {}, columns: PHONE_RAW_COLUMNS, rows: [], secondColumns: C, seconds, events: [],
  }
}

describe('時刻の読み方', () => {
  it('時:分・時:分:秒を読み、読めないものは null', () => {
    expect(parseClock('18:06')).toEqual([18, 6, 0])
    expect(parseClock(' 8:06:30 ')).toEqual([8, 6, 30])
    expect(parseClock('18:6')).toBeNull()
    expect(parseClock('24:00')).toBeNull()
    expect(parseClock('18:60')).toBeNull()
  })

  it('日付は記録から。終わりがなければ既定の長さ、終わり・秒も書ける。名前は答えつきの記録の key なら同じ名前', () => {
    const segs = parseAt('18:09=bouncy, 18:06=sitmid,18:12:30-18:14=腕振り', at(10, 18, 0), at(10, 18, 30))
    expect(segs.map((s) => [s.key, s.start, s.end, s.known])).toEqual([
      ['sitmid', at(10, 18, 6), at(10, 18, 6) + AT_DEFAULT_SEC * 1000, true],
      ['bouncy', at(10, 18, 9), at(10, 18, 10), true],
      ['腕振り', at(10, 18, 12, 30), at(10, 18, 14), false],
    ])
    expect(segs[0].name).toBe('腰を落とす（中）')
    expect(segs[2].name).toBe('腕振り')
  })

  it('夜中の 0 時をまたいだ走りは、0 時すぎの時刻を次の日にする', () => {
    const segs = parseAt('23:55=sitmid,00:05=bouncy,23:59-00:01=over', at(10, 23, 40), at(11, 0, 20))
    expect(segs.map((s) => [s.start, s.end])).toEqual([
      [at(10, 23, 55), at(10, 23, 56)],
      [at(10, 23, 59), at(11, 0, 1)],
      [at(11, 0, 5), at(11, 0, 6)],
    ])
  })

  it('書き方が違うと止める', () => {
    expect(() => parseAt('', at(10, 18, 0), at(10, 18, 30))).toThrow()
    expect(() => parseAt('18:06', at(10, 18, 0), at(10, 18, 30))).toThrow()
    expect(() => parseAt('18:06-1807=sitmid', at(10, 18, 0), at(10, 18, 30))).toThrow()
  })
})

describe('時刻で切る', () => {
  const from = at(10, 18, 0)
  const log = fakeLog(from, 20 * 60) // 18:00〜18:20 の 1200 秒

  it('区間は両端の秒を除き、ふつうは区間とその両端の外、直前のふつうは区間の前の決まった長さ', () => {
    const segs = parseAt('18:10=sitmid', from, from + 1200_000)
    const { normal, cuts } = cutAt(atSeconds(log), segs)
    const c = cuts[0]
    expect(c.xs.length).toBe(AT_DEFAULT_SEC - 2 * AT_TRIM_SEC)
    expect(c.xs[0].T).toBe(at(10, 18, 10, AT_TRIM_SEC))
    expect(c.xs[c.xs.length - 1].T).toBe(at(10, 18, 11) - (AT_TRIM_SEC + 1) * 1000)
    expect(normal.length).toBe(1200 - AT_DEFAULT_SEC - 2 * AT_TRIM_SEC)
    expect(normal.some((x) => x.T >= at(10, 18, 10) - AT_TRIM_SEC * 1000 && x.T < at(10, 18, 11) + AT_TRIM_SEC * 1000)).toBe(false)
    expect(c.local.length).toBe(AT_LOCAL_SEC)
    expect(c.local[c.local.length - 1].T).toBe(at(10, 18, 10) - (AT_TRIM_SEC + 1) * 1000)
  })

  it('判定していない秒（基準ができる前・GPS で止めた）は、区間にもふつうにも入れない。少なければ注意', () => {
    // 始めの 3 分は基準ができる前。18:10:20〜18:10:40 は GPS で止めた
    const gated = (i: number) => (i >= 620 && i < 640 ? 3 : 0)
    const l2 = fakeLog(from, 1200, { judged: (i) => i >= 180 && !gated(i), gate: gated })
    const segs = parseAt('18:10=sitmid,18:04=bouncy', from, from + 1200_000)
    const { normal, cuts } = cutAt(atSeconds(l2), segs)
    expect(normal.every((x) => x.T >= from + 180_000)).toBe(true)
    expect(cuts[1].xs.length).toBe(20)
    expect(cuts[1].all.filter((x) => x.gated).length).toBe(20)
    // 18:04 の直前のふつう（18:01:50〜18:03:50）は、基準ができる前（〜18:03:00）を除いて 50 秒
    expect(cuts[0].local.length).toBe(50)
    const w = atWarnings(cutAt(atSeconds(fakeLog(from, 1200, { judged: (i) => i < 600 })), segs).cuts, from, from + 1200_000)
    expect(w.some((x) => x.includes('18:10=sitmid') && x.includes('値に使った秒が 0 秒'))).toBe(true)
  })

  it('記録の外の時刻は注意を出し、記録の中で 0 時をまたいでも切れる', () => {
    const late = at(10, 23, 50)
    const l3 = fakeLog(late, 30 * 60) // 23:50〜0:20
    const segs = parseAt('00:05=sitmid,00:40=bouncy', late, late + 1800_000)
    expect(segs[0].start).toBe(at(11, 0, 5))
    const { cuts } = cutAt(atSeconds(l3), segs)
    expect(cuts[0].xs.length).toBe(AT_DEFAULT_SEC - 2 * AT_TRIM_SEC)
    expect(cuts[1].all.length).toBe(0)
    const w = atWarnings(cuts, late, late + 1800_000)
    expect(w.filter((x) => x.includes('記録の外'))).toHaveLength(1)
    expect(w[0]).toContain('00:40=bouncy')
  })

  it('表を出す（区間と秒・値・ふつうからの変わり・直前のふつうからの変わり）', () => {
    const md = atReport(log, '18:10=sitmid,18:14=腕振り', 'x.json')
    expect(md).toContain('| 18:10=sitmid | 腰を落とす（中） | 18:10:00〜18:11:00 | 40 | 40 |')
    expect(md).toContain('### ふつう（全体）からの変わり')
    expect(md).toContain('### 直前のふつう（120 秒）からの変わり')
    expect(md).toContain('そのまま名前にした）：腕振り')
    // 気圧計の値のない記録（ウェブ・前の記録）は、気圧計の表を出さない。ある記録（iPhone アプリ）は区間ごとの高さの変わりを出す
    expect(md).not.toContain('気圧計')
    const baro = Array.from({ length: 1200 }, (_, i) => [i, from + i * 1000, i / 100, 101])
    const withBaro = atReport({ ...log, baroColumns: PHONE_BARO_COLUMNS, baro }, '18:10=sitmid', 'x.json')
    expect(withBaro).toContain('### 気圧計の高さの変わり')
    expect(withBaro).toMatch(/\| 腰を落とす（中）（18:10） \| \+0\.6 \| 60 \|/)
  })

  it('--speed-all：GPS の速さだけで判定しなかった秒（遅い・速い・GPS なし）を足し、止まった・付け方の問題・速さの基準なしは足さない', () => {
    const g = (n: (typeof SPEED_GATES)[number]) => SPEED_GATES.indexOf(n)
    // 18:10:10〜18:10:50 の 40 秒：10 秒ずつ 遅い・速さの基準なし・止まった・付け方の問題（腰以外）。区間の前後は遅い
    const kind = (i: number) => (i < 610 || i >= 650 ? (i >= 500 && i < 600 ? 'slow' : 'ok') : ['slow', 'noBase', 'stop', 'mount'][Math.floor((i - 610) / 10)])
    const l4 = fakeLog(from, 1200, {
      judged: (i) => kind(i) === 'ok',
      gate: (i) => (kind(i) === 'slow' ? g('slow') : kind(i) === 'noBase' ? g('noBase') : 0),
      cadence: (i) => (kind(i) === 'stop' ? null : 170),
      mount: (i) => (kind(i) === 'mount' ? 1 : 0),
      speed: (i) => (kind(i) === 'slow' ? 2.0 : 2.5),
    })
    const segs = parseAt('18:10=sitmid', from, from + 1200_000)
    const secs = atSeconds(l4)
    expect(cutAt(secs, segs).cuts[0].xs).toHaveLength(0)
    const { normal, cuts } = cutAt(secs, segs, true)
    expect(cuts[0].xs.map((x) => (x.T - at(10, 18, 10)) / 1000)).toEqual(Array.from({ length: 10 }, (_, k) => 10 + k))
    // 直前のふつう（18:07:50〜18:09:50）にも、遅い秒が入る
    expect(cuts[0].local).toHaveLength(AT_LOCAL_SEC)
    // 遅い 100 秒のうち、区間の前の両端の 10 秒（18:09:50〜）を除いた 90 秒が、ふつうに足される
    expect(normal.length).toBe(cutAt(secs, segs).normal.length + 90)
    const md = atReport(l4, '18:10=sitmid', '', { speedAll: true })
    expect(md).toContain('使った秒：--speed-all')
    // 見た 40・使った 10（遅い）・うち速さだけ 10・止まった 10・GPS で止めた 20（遅い・速さの基準なし）。速さは区間 7.2 km/h、直前のふつう（遅い 90 秒・ふつう 30 秒）の真ん中 7.2 km/h
    expect(md).toContain('| 40 | 10 | 10 | 10 | 20 | 120 | 7.2・7.2・+0.0% |')
    expect(atReport(l4, '18:10=sitmid')).toContain('使った秒：アプリが判定した秒だけ')
  })
})
