import { describe, expect, it } from 'vitest'
import { Drill, drillPlan, LAB_TIME, MOUNT_STOPS, MOUNT_TIME } from './drill'
import { dropOscillation, labMount, labRows, labSeconds, sectionsFromMarks } from './labValues'
import { PHRASES } from '../../core/phrases'
import type { PhoneLog } from './log'

// 答えつきの記録の付け方の区間（drill.ts の MOUNT_STOPS。計画は sim/plan-blender-mount.md の 6）
describe('答えつきの記録：付け方の区間', () => {
  const marksOf = (p: ReturnType<typeof drillPlan>) => p.phases.filter((x) => x.mark).map((x) => x.mark)

  it('付け方の区間なしは、いままでどおり（自由走で終わる）', () => {
    const p = drillPlan({ version: 'lab', extra: false })
    expect(p.phases.at(-1)!.kind).toBe('free')
    expect(p.phases.some((x) => x.kind === 'mount' || x.kind === 'drop')).toBe(false)
  })

  it('あとに続ける：答えつきの区間（最後のふつう）のあと、付け直す7回。いつもどおり・いつもどおり・上へ・横向き・ゆるめる・腰の後ろ・しっかり。付け直すごとに 立つ → 引き下げる → 走り始める → ふつう（→ 腰を落とす）。自由走には入らず終わる', () => {
    const base = drillPlan({ version: 'lab', extra: false })
    const p = drillPlan({ version: 'lab', extra: false, mount: 'with' })
    const k = p.phases.findIndex((x) => x.kind === 'mount')
    // 答えつきの区間は、そのまま（最後のふつうまで同じ並び・同じ時刻）
    expect(p.phases.slice(0, k)).toEqual(base.phases.slice(0, k))
    expect(p.phases[k - 1].mark).toBe('normal2')
    const block = p.phases.slice(k)
    expect(block.filter((x) => x.kind === 'mount').map((x) => x.mark)).toEqual(['mfix1', 'mfix2', 'mup', 'mside', 'mloose', 'mback', 'mfix3'])
    expect(block.filter((x) => x.mark === 'mstill')).toHaveLength(7)
    expect(block.filter((x) => x.mark === 'mdrop')).toHaveLength(7)
    expect(block.filter((x) => x.mark === 'mnormal')).toHaveLength(7)
    expect(block.filter((x) => x.mark === 'msit')).toHaveLength(MOUNT_STOPS.filter((m) => m.sit).length)
    // 1つの付け方の並び
    expect(block.slice(0, 5).map((x) => x.kind)).toEqual(['mount', 'still', 'drop', 'start', 'run'])
    expect(block.slice(5, 11).map((x) => x.mark ?? x.kind)).toEqual(['mfix2', 'mstill', 'mdrop', 'start', 'mnormal', 'msit'])
    // 自由走はなく、done で終わる（最後のふつうは60秒）
    expect(p.phases.some((x) => x.kind === 'free')).toBe(false)
    expect(p.phases.at(-1)!.kind).toBe('done')
    expect(p.phases.at(-2)!.mark).toBe('mnormal')
    expect(p.phases.at(-2)!.sec).toBe(MOUNT_TIME.last)
    expect(p.cues.filter((c) => c.at === p.total).map((c) => c.mark ?? c.say)).toEqual(['protocol:mnormal:end', PHRASES.labMountDone, 'protocol:done'])
    p.phases.slice(1).forEach((x, i) => expect(x.start).toBe(p.phases[i].start + p.phases[i].sec))
    // 言葉：最初の付け直しの始めに、付け方の区間の説明と付け直し方。上へ・横向き・ゆるめるは、それぞれの言葉
    const said = (at: number) => p.cues.filter((c) => c.at === at && c.say).map((c) => c.say)
    expect(said(block[0].start)).toEqual([PHRASES.labMountBegin, PHRASES.labMountFix])
    const up = block.find((x) => x.mark === 'mup')!
    expect(said(up.start)).toEqual([PHRASES.labMountUp])
    expect(said(block[1].start)).toEqual([PHRASES.drillStill])
    expect(said(block[2].start)).toEqual([PHRASES.labDrop])
    expect(said(block[3].start)).toEqual([PHRASES.labRestart])
    // 腰を落とすの言葉は、始まりの lead 秒前（ふつうの区間の中）
    const sit = block.find((x) => x.mark === 'msit')!
    expect(said(sit.start - MOUNT_TIME.lead)).toEqual([PHRASES.labSitMid])
    // 時刻の順に並んでいる
    p.cues.slice(1).forEach((c, i) => expect(c.at).toBeGreaterThanOrEqual(p.cues[i].at))
    // 付け方の区間はおよそ 22分（腰の後ろを足して、1つ分 215秒のびた）
    expect((p.total - block[0].start) / 60).toBeGreaterThan(21)
    expect((p.total - block[0].start) / 60).toBeLessThan(23)
  })

  it('腰の後ろ（2026-12-10）：ゆるめるのあと、しっかり戻すの前。止まって付け直す → 立つ → 引き下げる → 走り始める → ふつう → 腰を落とす。印と言葉が合図に入る', () => {
    for (const mount of ['with', 'only'] as const) {
      const p = drillPlan({ version: 'lab', extra: false, mount })
      const stops = p.phases.filter((x) => x.kind === 'mount').map((x) => x.mark)
      expect(stops.indexOf('mback')).toBe(stops.indexOf('mloose') + 1)
      expect(stops.indexOf('mfix3')).toBe(stops.indexOf('mback') + 1)
      expect(stops.at(-1)).toBe('mfix3')
      const k = p.phases.findIndex((x) => x.mark === 'mback')
      expect(p.phases.slice(k, k + 6).map((x) => x.mark ?? x.kind)).toEqual(['mback', 'mstill', 'mdrop', 'start', 'mnormal', 'msit'])
      const back = p.phases[k]
      expect(back.sec).toBe(MOUNT_TIME.stop + 15)
      const marks = p.cues.filter((c) => c.mark).map((c) => c.mark)
      expect(marks).toContain('protocol:mback:start')
      expect(marks).toContain('protocol:mback:end')
      expect(p.cues.find((c) => c.mark === 'protocol:mback:start')!.at).toBe(back.start)
      expect(p.cues.find((c) => c.mark === 'protocol:mback:end')!.at).toBe(back.start + back.sec)
      expect(p.cues.filter((c) => c.at === back.start && c.say).map((c) => c.say)).toEqual([PHRASES.labMountBack])
    }
  })

  it('付け方だけ：準備・ジャンプ・立つ・走り始める・ふつう4分のあと、すぐ付け直す', () => {
    const p = drillPlan({ version: 'lab', extra: false, mount: 'only' })
    expect(p.phases.slice(0, 6).map((x) => x.kind)).toEqual(['setup', 'jump', 'still', 'start', 'run', 'mount'])
    expect(p.phases[4].mark).toBe('normal1')
    expect(p.phases[4].sec).toBe(LAB_TIME.base)
    expect(marksOf(p).filter((m) => m === 'back')).toHaveLength(0)
    expect(p.phases.at(-1)!.kind).toBe('done')
  })

  it('付け方の区間に入ったかは、最初の付け直しから後', () => {
    const d = new Drill({ version: 'lab', extra: false, mount: 'with' }, 0)
    const k = d.phases.find((x) => x.kind === 'mount')!.start
    expect(d.inMount(k - 1)).toBe(false)
    expect(d.inMount(k + 1)).toBe(true)
    expect(d.inMount(d.total - 1)).toBe(true)
    expect(new Drill({ version: 'lab', extra: false }, 0).inMount(5000)).toBe(false)
  })
})

// 引き下げて放した揺れ：周波数と減衰の割合を、作った揺れから出し直せるか（1秒に60回）
describe('付け方の区間：引き下げて放した揺れ', () => {
  const make = (hz: number, zeta: number, fs = 60, seed = 1) => {
    let r = seed
    const rnd = () => {
      r = (r * 1664525 + 1013904223) >>> 0
      return r / 4294967296 - 0.5
    }
    const out: { t: number; a: [number, number, number] }[] = []
    const wn = 2 * Math.PI * hz
    const wd = wn * Math.sqrt(1 - zeta * zeta)
    const releases = [2, 5, 8]
    for (let i = 0; i < 11 * fs; i++) {
      const t = i / fs + rnd() * 0.002
      let x = 0
      for (const t0 of releases) if (t >= t0) x += 6 * Math.exp(-zeta * wn * (t - t0)) * Math.cos(wd * (t - t0))
      // 上向きは y。重力 9.8 と小さな雑音
      out.push({ t, a: [rnd() * 0.05, 9.8 + x + rnd() * 0.05, rnd() * 0.05] })
    }
    return out
  }
  it.each([
    [4, 0.12],
    [6, 0.15],
    [9, 0.1],
    [12, 0.2],
  ])('%s Hz・減衰の割合 %s', (hz, zeta) => {
    const r = dropOscillation(make(hz, zeta), [0, 1, 0])
    expect(r.drops).toBe(3)
    expect(r.hz!).toBeGreaterThan(hz - 0.6)
    expect(r.hz!).toBeLessThan(hz + 0.6)
    expect(r.zeta!).toBeGreaterThan(zeta * 0.6)
    expect(r.zeta!).toBeLessThan(zeta * 1.5)
  })
  it('17Hz（ふつうに締めたベルトの見込み）は、1秒に60回では荒い（2Hz 以内）', () => {
    const r = dropOscillation(make(17, 0.25), [0, 1, 0])
    expect(Math.abs(r.hz! - 17)).toBeLessThan(2)
    expect(r.zeta!).toBeGreaterThan(0.15)
    expect(r.zeta!).toBeLessThan(0.4)
  })
  it('揺れがなければ、見つけない', () => {
    const still = Array.from({ length: 600 }, (_, i) => ({ t: i / 60, a: [0, 9.8, 0] as [number, number, number] }))
    expect(dropOscillation(still, [0, 1, 0]).drops).toBe(0)
  })
})

// 記録から：付け直したあとの立つ間の向きの変わりと、区間の名前
describe('付け方の区間：記録の表', () => {
  it('立つ間の重力の向きの変わり（度）と、付け直したあとのふつう・腰を落とすの名前', () => {
    const rows: (number | null)[][] = []
    const events: [number, string][] = []
    const add = (key: string, s: number, e: number) => events.push([s, `protocol:${key}:start`], [e, `protocol:${key}:end`])
    // 最初の立つ間（0〜14秒）は上向きが y、付け直したあと（100〜114秒）は x へ 30° 傾いた向き
    const deg = (30 * Math.PI) / 180
    for (let i = 0; i < 200 * 60; i++) {
      const t = i / 60
      const tilt = t >= 100
      const a = tilt ? [9.8 * Math.sin(deg), 9.8 * Math.cos(deg), 0] : [0, 9.8, 0]
      rows.push([t, t * 1000, a[0], a[1], a[2], 0, 0, 0, 1])
    }
    add('still', 0, 14)
    add('normal1', 20, 80)
    add('mfix2', 80, 100)
    add('mstill', 100, 114)
    add('mdrop', 114, 130)
    add('mnormal', 130, 170)
    add('msit', 170, 200)
    const log: PhoneLog = {
      id: 'x', mode: 'phone', startedAt: 0, clock: { perfMs: 0, epochMs: 0 }, device: { userAgent: '', intervalMs: null, gyro: true }, units: {},
      columns: ['t', 'wallMs', 'ax', 'ay', 'az', 'gx', 'gy', 'gz', 'state'], rows, secondColumns: ['t', 'wallMs', 'gyroHf'], seconds: [], events,
    }
    const { sections } = sectionsFromMarks(log)
    expect(sections.find((s) => s.key === 'mfix2')!.kind).toBe('mount')
    expect(sections.find((s) => s.key === 'mnormal')!.after).toBe('mfix2')
    expect(sections.find((s) => s.key === 'msit')!.after).toBe('mfix2')
    const m = labMount(log, sections)
    expect(m).toHaveLength(1)
    expect(m[0].degFirst!).toBeCloseTo(30, 1)
    expect(m[0].degPrev!).toBeCloseTo(30, 1)
    // 区間の行：付け直したあとのふつうと腰を落とすは、付け方の名前つき。まとめた行には入れない
    const { rows: lr, groups } = labRows(labSeconds(log), sections)
    expect(lr.map((r) => r.label)).toContain('ふつう（付け直したあと）：付け直す（いつもどおり）')
    expect(groups.some((g) => g.label.includes('付け直したあと'))).toBe(false)
  })
})
