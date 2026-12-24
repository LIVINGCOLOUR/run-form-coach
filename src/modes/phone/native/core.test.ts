import { describe, expect, it } from 'vitest'
import { assembleLog, type LogChunk } from '../../../core/logChunks'
import { PHRASES, phraseId } from '../../../core/phrases'
import { LAB_TIME, labPlan } from '../drill'
import { PHONE_LOG_PATHS, type PhoneLog } from '../log'
import { PhoneLoop } from '../loop'
import { cueLine, cueLines, type CueKnob } from '../params'
import { PhoneRun } from '../session'
import { demoRun, simulateRun } from '../simulate'
import { NativeRun, replayOf, type NativeSpeak, type NativeTone } from './core'

// iPhone アプリの中の計算（JavaScriptCore で動かす native/core.ts）を、模擬データで確かめる。
// ウェブの走る画面と同じ順（値を流す → 1/4秒ごとの見回り）で PhoneRun を直接動かしたものと、記録・声・音が同じになるか、
// 60秒ごとのかたまりをつなぎ直すと、1つの記録と同じになるかを見る

const UP0 = 5000 // 起動からの秒（Core Motion の時計にあたる）
const EPOCH = 1_790_000_000_000
const host = { tone: false, tempo: null, gpsError: null }

// 1/4秒ごとに step を呼び、60秒ごとにかたまりを取る。返すのは声・音・かたまり・終わり
function drive(nr: NativeRun, untilVirtualSec: number, sim: number, every = 60) {
  const speak: NativeSpeak[] = []
  const tone: NativeTone[] = []
  const chunks: LogChunk[] = []
  let metas: PhoneLog[] = []
  let lastChunk = 0
  let finishAsked = false
  for (let k = 1; (k * 0.25 * sim) <= untilVirtualSec; k++) {
    const up = UP0 + k * 0.25
    const s = nr.step(up, host)
    speak.push(...s.speak)
    tone.push(...s.tone)
    if (s.finish) {
      finishAsked = true
      break
    }
    if (up - lastChunk >= every / sim && k > 1) {
      lastChunk = up
      const c = nr.chunk()
      if (c.chunk) chunks.push(structuredClone(c.chunk))
      metas = [structuredClone(c.meta)]
    }
  }
  return { speak, tone, chunks, metas, finishAsked }
}

describe('iPhone アプリの中の計算（native/core.ts）', () => {
  it('模擬の走り：ピッチの声（音声ファイルの id つき）とメトロノームが出て、記録はウェブと同じ形', () => {
    const sim = 10
    const nr = new NativeRun({ where: 'treadmill', sim, up: UP0, epochMs: EPOCH, userAgent: 'test' })
    const r = drive(nr, 370, sim)
    const f = nr.finish(UP0 + 370 / sim)
    // 声：ピッチの声が出て、言葉から音声ファイルの id を引けている
    expect(r.speak.length).toBeGreaterThan(0)
    for (const s of r.speak) expect(s.id).toBe(phraseId(s.text) ?? null)
    expect(r.speak.every((s) => s.id !== null)).toBe(true)
    // メトロノーム：鳴らす知らせにはテンポ（基準のピッチ）が付く
    const on = r.tone.filter((t) => t.on)
    expect(on.length).toBeGreaterThan(0)
    for (const t of on) if (t.on) expect(t.bpm).toBeGreaterThan(160)
    // 結果と記録
    expect(f.session).not.toBeNull()
    expect(f.session!.logId).toBe(f.meta.id)
    expect(f.meta.recording).toBe(false)
    expect(f.meta.chunks!.paths).toEqual(PHONE_LOG_PATHS)
    expect(f.meta.events.some(([, e]) => e === 'host:ios-app')).toBe(true)
  })

  it('かたまりをつなぎ直すと、同じ値を1つの PhoneRun に流した記録と同じになる（ウェブの走る画面と同じ順）', async () => {
    const sim = 10
    const nr = new NativeRun({ where: 'treadmill', sim, up: UP0, epochMs: EPOCH, userAgent: 'test' })
    const r = drive(nr, 370, sim)
    const f = nr.finish(UP0 + 370 / sim)
    const all = [...r.chunks, ...(f.chunk ? [f.chunk] : [])]
    expect(all.length).toBeGreaterThan(3)
    const byN = new Map(all.map((c) => [c.n, c]))
    const log = await assembleLog(structuredClone(f.meta), async (n) => byN.get(n))

    // 同じ値・同じ時刻で、ウェブの走る画面と同じ順に PhoneRun と見回りを動かす
    const run = new PhoneRun({ perfMs: UP0 * 1000, epochMs: EPOCH }, { userAgent: 'test', intervalMs: null, sim }, 'treadmill')
    run.rec.event(UP0, 'host:ios-app')
    const loop = new PhoneLoop(run, UP0)
    const data = demoRun()
    let i = 0
    const said: string[] = []
    for (let k = 1; k * 0.25 * sim <= 370; k++) {
      const t = UP0 + k * 0.25 * sim
      while (i < data.length && UP0 + data[i].t <= t) {
        const d = data[i++]
        for (const e of run.feed({ ...d, t: UP0 + d.t })) if (e.type === 'speak') said.push(e.text)
      }
      const s = loop.step(t)
      for (const e of s.events) if (e.type === 'speak') said.push(e.text)
      if (s.say) {
        run.said(t, s.say)
        said.push(s.say)
      }
    }
    run.stopDrill(UP0 + 370)
    const direct = run.finish().log

    expect(r.speak.map((s) => s.text)).toEqual(said)
    expect(log.rows).toEqual(direct.rows)
    expect(log.seconds).toEqual(direct.seconds)
    expect(log.events).toEqual(direct.events)
    // 記録の形（キー）もウェブと同じ
    const keys = (o: object) => Object.keys(o).filter((k) => !['chunks', 'recording', 'updatedAt'].includes(k)).sort()
    expect(keys(log)).toEqual(keys(direct))
  })

  it('答えつきの記録（/lab/）：区間の指示の声が音声ファイルの id つきで出て、区間の印が記録に残る', () => {
    const sim = 20
    const nr = new NativeRun({ where: 'treadmill', kind: { kind: 'drill', drill: { version: 'lab', extra: false } }, sim, up: UP0, epochMs: EPOCH, userAgent: 'test' })
    const plan = labPlan()
    // 最初のふつう4分の始まりの少しあとまで
    const first = plan.phases.find((p) => p.kind === 'run')!
    const r = drive(nr, first.start + 30, sim)
    const said = r.speak.map((s) => s.text)
    const cues = plan.cues.filter((c) => c.say && c.at <= first.start + 30).map((c) => c.say)
    expect(said.filter((s) => cues.includes(s))).toEqual(cues)
    // 区間の指示は、どれも音声ファイルがある
    for (const s of r.speak) expect(s.id, s.text).not.toBeNull()
    const f = nr.finish(UP0 + (first.start + 30) / sim)
    expect(f.meta.events.some(([, e]) => e === 'kind:drill:lab:base')).toBe(true)
    expect(f.meta.events.some(([, e]) => e === 'protocol:jump1:start')).toBe(true)
    expect(LAB_TIME.base).toBeGreaterThan(0)
  })

  it('いっしょに記録するセンサー（/lab/）：sensor:log を書き、区間の印をもれなく同じ時刻で返し、結果に記録の id を入れる', () => {
    const sim = 20
    const kind = { kind: 'drill', drill: { version: 'lab', extra: false, order: 'head' } } as const
    const nr = new NativeRun({ where: 'outdoor', kind, sim, up: UP0, epochMs: EPOCH, userAgent: 'test', sensorLogId: 'sensor-log-1' })
    const marks: [number, string][] = []
    // 頭の並びの、最初の崩しの区間の途中まで走って、長押しで終える
    const plan = labPlan(undefined, 'head')
    const second = plan.phases.filter((p) => p.kind === 'run')[1]
    for (let k = 1; k * 0.25 * sim <= second.start + 10; k++) marks.push(...nr.step(UP0 + k * 0.25, host).marks)
    const f = nr.finish(UP0 + (second.start + 10) / sim)
    marks.push(...f.marks)
    // 記録の events のうち、区間の印（protocol:…）と記録の種類（kind:drill:…）が、ちょうど1回ずつ・同じ時刻で写る（ウェブの markCopier と同じ）
    const want = f.meta.events.filter(([, e]) => /^(protocol:|kind:drill:)/.test(e))
    expect(want.length).toBeGreaterThan(4)
    expect(marks).toEqual(want)
    expect(marks.some(([, e]) => e === 'kind:drill:lab:head')).toBe(true)
    // 終えたときの印（途中でやめた区間）も入る
    expect(f.marks.length).toBeGreaterThan(0)
    expect(f.meta.events).toContainEqual([UP0, 'sensor:log sensor-log-1'])
    expect(f.session!.sensorLogId).toBe('sensor-log-1')
  })

  it('いっしょに記録するセンサーがないときは、印を返さず、結果にも入れない', () => {
    const sim = 20
    const nr = new NativeRun({ where: 'treadmill', kind: { kind: 'drill', drill: { version: 'lab', extra: false } }, sim, up: UP0, epochMs: EPOCH, userAgent: 'test' })
    let n = 0
    for (let k = 1; k * 0.25 * sim <= 120; k++) n += nr.step(UP0 + k * 0.25, host).marks.length
    const f = nr.finish(UP0 + 120 / sim)
    expect(n + f.marks.length).toBe(0)
    expect(f.session?.sensorLogId).toBeUndefined()
    expect(f.meta.events.some(([, e]) => e.startsWith('sensor:log'))).toBe(false)
  })

  it('書けなかったかたまりは戻し、次にもう一度出す', () => {
    const sim = 10
    const nr = new NativeRun({ where: 'treadmill', sim, up: UP0, epochMs: EPOCH, userAgent: 'test' })
    drive(nr, 30, sim, Infinity)
    const a = nr.chunk()
    const rowsA = a.chunk!.data.rows.length
    expect(a.chunk!.n).toBe(0)
    nr.chunkFailed()
    const b = nr.chunk()
    expect(b.chunk!.n).toBe(0)
    expect(b.chunk!.data.rows.length).toBe(rowsA)
    expect(b.meta.chunks!.n).toBe(1)
  })

  it('テスト：始めの言葉を言って記録に残す', () => {
    const nr = new NativeRun({ where: 'outdoor', kind: { kind: 'test' }, up: UP0, epochMs: EPOCH, userAgent: 'test' })
    const s = nr.step(UP0 + 0.25, host)
    expect(s.speak[0]).toEqual({ text: PHRASES.testStart, id: 'testStart' })
    expect(nr.run.log.events.some(([, e]) => e === PHRASES.testStart)).toBe(true)
  })

  it('身長（体格と速さの目安との比べ）は、始める値から走りに渡し、記録には入れない。なければ null', () => {
    const nr = new NativeRun({ where: 'outdoor', up: UP0, epochMs: EPOCH, userAgent: 'test', heightCm: 168 })
    expect(nr.run.heightCm).toBe(168)
    expect(JSON.stringify(nr.run.log)).not.toMatch(/height|168/i)
    expect(new NativeRun({ where: 'outdoor', up: UP0, epochMs: EPOCH, userAgent: 'test' }).run.heightCm).toBeNull()
  })

  it('記録した書き出しから、生の値を流し直す形にする（印のない前のウェブの記録は、並びと iOS の符号をそろえる。axes.ts）', () => {
    const columns = ['t', 'wallMs', 'ax', 'ay', 'az', 'gx', 'gy', 'gz', 'state']
    const rows = [[10, 0, 1, 2, 3, 0.1, 0.2, 0.3, 0], [10.01, 0, 1, 2, 3, null, null, null, 0]]
    // 印のある記録（いまの決まり）はそのまま
    const ms = replayOf(JSON.stringify({ log: { columns, rows, motion: { axes: 2, accSign: 1 }, device: { userAgent: 'test' } } }))
    expect(ms[0]).toEqual({ t: 0, ax: 1, ay: 2, az: 3, gx: 0.1, gy: 0.2, gz: 0.3 })
    expect(ms[1].t).toBeCloseTo(0.01)
    expect(ms[1].gx).toBeUndefined()
    // 印のない iPhone のウェブの記録：gx〜gz は本当の y・z・x 軸まわり、加速度は符号が逆
    const old = replayOf(JSON.stringify({ log: { columns, rows, device: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Bluefy/3.9.3' } } }))
    expect(old[0]).toEqual({ t: 0, ax: -1, ay: -2, az: -3, gx: 0.3, gy: 0.1, gz: 0.2 })
    // 印のないネイティブの記録はそのまま
    const nat = replayOf(JSON.stringify({ log: { columns, rows, device: { userAgent: 'Mozilla/5.0 (iPhone) RunFormCoachApp/0.1' } } }))
    expect(nat[0]).toEqual({ t: 0, ax: 1, ay: 2, az: 3, gx: 0.1, gy: 0.2, gz: 0.3 })
  })
  // 4分ふつうに走って基準を作り、そのあと同じピッチで上下動を 9cm → 7cm（接地の割合が約2割増える）にして90秒。
  // ウェブの PhoneRun なら「腰が沈んで…」と言う走り（session.test.ts の接地の声）を、アプリの計算に値として流す
  const sinkRun = (cueSteps?: Partial<Record<CueKnob, number>>) => {
    const real = { noise: 0.5, jitter: 0.02, rollDeg: 4, yawDeg: 6, impact: 20, orientation: [90, 0, 0] as [number, number, number], cadence: 172, brakingMs: 0.3 }
    const data = [...simulateRun({ ...real, bounceCm: 9, seconds: 240, seed: 21 }), ...simulateRun({ ...real, bounceCm: 7, seconds: 90, seed: 22, t0: 240 })]
    const nr = new NativeRun({ where: 'treadmill', up: UP0, epochMs: EPOCH, userAgent: 'test', ...(cueSteps ? { cueSteps } : {}) })
    const said: string[] = []
    let i = 0
    for (let k = 1; i < data.length; k++) {
      const until = k * 0.25
      const flat: number[] = []
      for (; i < data.length && data[i].t < until; i++) {
        const d = data[i]
        flat.push(UP0 + d.t, d.ax, d.ay, d.az, d.gx ?? 0, d.gy ?? 0, d.gz ?? 0)
      }
      nr.feed(flat)
      said.push(...nr.step(UP0 + until, host).speak.map((x) => x.text))
    }
    return { nr, said }
  }

  it('声のつまみの段（cueSteps）が計算に届き、使った線が記録に残る。渡さない・知らない値はふつう', () => {
    const plain = sinkRun()
    expect(plain.said).toContain(PHRASES.phoneSink)
    expect(plain.nr.run.log.cueLines).toEqual(cueLines())
    const start = (cueSteps: Partial<Record<CueKnob, number>>) => new NativeRun({ where: 'treadmill', up: UP0, epochMs: EPOCH, userAgent: 'test', cueSteps }).run
    for (const v of [-4, -1, 3]) {
      const run = start({ cadence: v, contact: -v })
      const want = { cadence: cueLine('cadence', v), contact: cueLine('contact', -v) }
      expect(run.log.cueLines).toEqual(want)
      for (const k of ['cadence', 'contact'] as const) expect(run.analyzer.items.find((x) => x.key === k)!.limits.cue).toBe(want[k])
    }
    expect(start({ cadence: 99, contact: 0.5 }).log.cueLines).toEqual(cueLines())
  }, 60000)
})
