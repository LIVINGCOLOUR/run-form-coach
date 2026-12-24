import { describe, expect, it } from 'vitest'
import { CUE, TONE } from '../../core/params'
import type { Values } from '../../core/engine'
import { PHRASES, RECOVER } from '../../core/phrases'
import { PHONE_CUE, PHONE_SAY, dutyOf, type PhoneItem, type PhoneSample } from './analyzer'
import { PHONE_LIMITS, PHONE_REF, PHONE_SUSTAIN, cueLine, cueLines, type CueLines } from './params'
import { PHONE_RAW_COLUMNS, PHONE_SECOND_COLUMNS, PHONE_STATES } from './log'
import { toMeasure, toMotionLike, type MotionLike } from './sensor'
import { PHONE_MEASURED, PHONE_VOICED, PhoneRun } from './session'
import { estimate, type PhoneMeasure } from './signal'
import { demoRun, simulateRun, simulateStanding } from './simulate'

// スマホ版の画面の裏側（センサーの値の直し方、1回の走り、記録の書き出し）を、模擬データで確かめる

const asMotion = (m: PhoneMeasure): MotionLike => toMotionLike(m)

describe('スマホ：センサーの値の直し方', () => {
  it('角速度は deg/s から rad/s に直し、alpha は x、beta は y、gamma は z にする（W3C の仕様・WebKit・Chromium。axes.ts）', () => {
    const m = toMeasure({ accelerationIncludingGravity: { x: 1, y: 2, z: 9.8 }, rotationRate: { alpha: 180, beta: 90, gamma: -45 } }, 3)!
    expect(m).toMatchObject({ t: 3, ax: 1, ay: 2, az: 9.8 })
    expect(m.gx).toBeCloseTo(Math.PI)
    expect(m.gy).toBeCloseTo(Math.PI / 2)
    expect(m.gz).toBeCloseTo(-Math.PI / 4)
  })

  it('加速度は accSign をかけて W3C の向きにする（iOS のウェブは −1）。toMotionLike は toMeasure の逆', () => {
    const m = toMeasure({ accelerationIncludingGravity: { x: 1, y: -2, z: -9.8 }, rotationRate: { alpha: 10, beta: 20, gamma: 30 } }, 0, -1)!
    expect(m).toMatchObject({ ax: -1, ay: 2, az: 9.8 })
    expect(m.gx).toBeCloseTo((10 * Math.PI) / 180) // 角速度の符号は変えない
    const back = toMeasure(toMotionLike(m), 0)!
    expect(back.gx).toBeCloseTo(m.gx!, 12)
    expect(back.gy).toBeCloseTo(m.gy!, 12)
    expect(back.gz).toBeCloseTo(m.gz!, 12)
    expect(back.az).toBe(m.az)
  })

  it('角速度が取れないときは付けず、加速度が取れないときは null', () => {
    const m = toMeasure({ accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 }, rotationRate: null }, 0)!
    expect(m.gx).toBeUndefined()
    expect(toMeasure({ accelerationIncludingGravity: { x: null, y: 0, z: 9.8 }, rotationRate: null }, 0)).toBeNull()
    expect(toMeasure({ accelerationIncludingGravity: null, rotationRate: null }, 0)).toBeNull()
  })

  it('加速度の3つの軸の符号がそろって逆の機種でも、同じ値を測る', () => {
    const ms = simulateRun({ cadence: 170, bounceCm: 8, brakingMs: 0.3, seconds: 4, orientation: [30, -50, 120], seed: 4, noise: 0.5, jitter: 0.02, impact: 20 })
    const a = estimate(ms)!
    const b = estimate(ms.map((m) => ({ ...m, ax: -m.ax, ay: -m.ay, az: -m.az })))!
    expect(b.cadence).toBeCloseTo(a.cadence, 6)
    expect(b.bounceCm).toBeCloseTo(a.bounceCm, 6)
    expect(b.brakingMs).toBeCloseTo(a.brakingMs, 6)
  })
})

// センサーの値を、画面と同じ道（toMeasure）で流し込む。時刻は performance.now() の秒にあたる値
// voiced を渡すと、その項目を声にしたとして通す（採点の --items all と同じ。アプリは PHONE_VOICED）
function feedAll(data: PhoneMeasure[], base = 1000, voiced?: ConstructorParameters<typeof PhoneRun>[4]) {
  const run = new PhoneRun({ perfMs: base * 1000, epochMs: 1_760_000_000_000 }, { userAgent: 'test', intervalMs: 16.7 }, 'treadmill', undefined, voiced)
  const said: { t: number; text: string }[] = []
  const tones: { t: number; on: boolean; bars?: number }[] = []
  for (const d of data) {
    const t = base + d.t
    for (const e of run.feed(toMeasure(asMotion(d), t)!)) {
      if (e.type === 'speak') said.push({ t, text: e.text })
      if (e.type === 'tone') tones.push(e.on ? { t, on: true, bars: e.bars } : { t, on: false })
    }
  }
  return { run, said, tones, end: base + data[data.length - 1].t }
}

describe('スマホ：1回の走りと記録', () => {
  const data = demoRun()
  const { run, said, end } = feedAll(data)

  it('走り始めの基準を作り、ピッチが落ちたら声をかける', () => {
    expect(run.analyzer.ref!.cadence).toBeCloseTo(172, 0)
    const cues = said.filter((s) => Object.values(PHONE_CUE).includes(s.text))
    expect(cues.length).toBeGreaterThan(0)
    expect(cues[0].text).toBe(PHONE_CUE.cadence)
    expect(cues[0].t).toBeGreaterThan(1000 + 245) // ピッチが落ちる前には声をかけない
  })

  it('生の値を、届いたコマすべて残す（時刻・ふつうの時刻・加速度・角速度 rad/s・しくみの状態）', () => {
    const log = run.log
    expect(log.columns).toEqual(PHONE_RAW_COLUMNS)
    expect(log.rows.length).toBe(data.length)
    expect(log.device.gyro).toBe(true)
    const i = 5000
    const row = log.rows[i]
    expect(row.length).toBe(PHONE_RAW_COLUMNS.length)
    expect(row[0]).toBeCloseTo(1000 + data[i].t, 3)
    // ふつうの時刻 = epochMs + (t×1000 − perfMs)
    expect(row[1]).toBe(Math.round(1_760_000_000_000 + data[i].t * 1000))
    expect(row[2]).toBeCloseTo(data[i].ax, 3)
    expect(row[5]).toBeCloseTo(data[i].gx!, 4)
    expect(PHONE_STATES[row[8]!]).toBe('running')
    expect(PHONE_STATES[log.rows[0][8]!]).toBe('waiting')
  })

  it('1秒ごとの判定の値を残す。基準ができる前は線と比べた値が null', () => {
    const log = run.log
    const col = (k: (typeof PHONE_SECOND_COLUMNS)[number]) => PHONE_SECOND_COLUMNS.indexOf(k)
    expect(log.secondColumns).toEqual(PHONE_SECOND_COLUMNS)
    expect(log.seconds.length).toBe(run.coach.samples.length)
    expect(log.seconds.length).toBeGreaterThan(300)
    for (const r of log.seconds) expect(r.length).toBe(PHONE_SECOND_COLUMNS.length)
    const early = log.seconds.find((r) => (r[col('sec')] as number) > 60 && (r[col('sec')] as number) < 120)!
    expect(early[col('cadence')]).toBeCloseTo(172, -1)
    expect(early[col('vCadence')]).toBeNull()
    expect(early[col('gyroHf')]).not.toBeNull()
    const late = log.seconds[log.seconds.length - 1]
    expect(late[col('vCadence')] as number).toBeGreaterThan(5) // 172 → 158 で約8%の下がり
    expect(late[col('wallMs')]).toBe(Math.round(1_760_000_000_000 + ((late[col('t')] as number) - 1000) * 1000))
  })

  it('話した言葉と、しくみの状態の切り替えを、時刻つきで残す', () => {
    const texts = run.log.events.map((e) => e[1])
    expect(texts).toContain('state:running')
    expect(texts).toContain(PHONE_CUE.cadence)
  })

  it('値が途切れたら、途切れたときの言葉を言う', () => {
    const r2 = feedAll(data.slice(0, 60 * 60))
    const said: string[] = []
    for (let t = r2.end; t < r2.end + 10; t += 0.25) for (const e of r2.run.tick(t)) if (e.type === 'speak') said.push(e.text)
    expect(said).toContain(PHONE_SAY.lost)
    expect(r2.run.log.events.map((e) => e[1])).toContain(PHONE_SAY.lost)
  })

  it('走り終わると結果をまとめ、記録とつなぐ。書き出しても形が崩れない', () => {
    expect(run.tick(end + 0.1)).toEqual([])
    const { session, log } = run.finish()
    expect(session).not.toBeNull()
    expect(session!.mode).toBe('phone')
    expect(session!.logId).toBe(log.id)
    expect(log.sessionId).toBe(session!.id)
    expect(session!.ref!.cadence).toBeCloseTo(172, 0)
    expect(session!.mount).toBeNull()
    expect(session!.durationSec).toBeGreaterThan(300)
    const back = JSON.parse(JSON.stringify({ log, session }))
    expect(back.log.rows.length).toBe(data.length)
    expect(back.log.seconds[0].length).toBe(PHONE_SECOND_COLUMNS.length)
  })

  it('走りが短ければ、結果は作らず記録だけ返す', () => {
    const r = feedAll(data.slice(0, 60 * 20))
    const { session, log } = r.run.finish()
    expect(session).toBeNull()
    expect(log.rows.length).toBe(60 * 20)
  })
})

describe('スマホ：接地（「腰が沈んで」と言う）と上下動（測って記録するだけ）', () => {
  const o: [number, number, number] = [90, 0, 0]
  const real = { noise: 0.5, jitter: 0.02, rollDeg: 4, yawDeg: 6, impact: 20, orientation: o }
  const texts = (said: { text: string }[]) => said.map((s) => s.text)
  // 4分ふつうに走って基準を作り、そのあと走り方を変えて90秒
  const after = (b: Partial<{ cadence: number; bounceCm: number; brakingMs: number }>, base = { cadence: 172, bounceCm: 9, brakingMs: 0.3 }) => [
    ...simulateRun({ ...real, ...base, seconds: 240, seed: 21 }),
    ...simulateRun({ ...real, ...base, ...b, seconds: 90, seed: 22, t0: 240 }),
  ]
  // 採点で「声が出たはずか」を見るときと同じく、上下動も声にしたとして通す
  const ALL = [...PHONE_VOICED, ...PHONE_MEASURED]

  it('アプリが声にするのはピッチと接地（上下動は測って記録するだけ）。接地の線は 12%、言葉は「腰が沈んで…」（2026-12-10 本人の決め）', () => {
    expect(PHONE_VOICED).toEqual(['cadence', 'contact'])
    expect(PHONE_MEASURED).toEqual(['bounce'])
    expect(PHONE_LIMITS.contact.cue).toBe(12)
    expect(PHONE_CUE.contact).toBe(PHRASES.phoneSink)
  })

  it('ピッチはそのままで弾む（上下動 +37%）と、上下動は線を越えて測れるが、声はかけない', () => {
    const data = after({ bounceCm: 11 }, { cadence: 172, bounceCm: 8, brakingMs: 0.3 })
    const { run, said } = feedAll(data)
    const late = run.coach.samples.slice(-30)
    expect(Math.min(...late.map((s) => s.values.bounce ?? 0))).toBeGreaterThan(20) // 崩れは測れている
    expect(texts(said)).not.toContain(PHONE_CUE.bounce)
    expect(texts(said)).not.toContain(PHONE_CUE.contact)
    expect(texts(said)).not.toContain(PHONE_CUE.cadence)
    expect(run.coach.cues.some((c) => c.item === 'bounce')).toBe(false)
  }, 30000)

  it('声にしたとして通すと（採点の --items all）、弾んだところで上下動の声が出る。崩れる前には言わない', () => {
    const { run, said } = feedAll(after({ bounceCm: 11 }, { cadence: 172, bounceCm: 8, brakingMs: 0.3 }), 1000, ALL)
    const b = said.filter((s) => s.text === PHONE_CUE.bounce)
    expect(b.length).toBeGreaterThanOrEqual(1)
    expect(b[0].t).toBeGreaterThan(1240) // feedAll の時刻は 1000 から
    expect(texts(said)).not.toContain(PHONE_CUE.cadence)
    expect(texts(said)).not.toContain(PHONE_CUE.contact)
    expect(run.coach.cues.some((c) => c.item === 'bounce')).toBe(true)
  }, 30000)

  it('ピッチはそのままで接地の割合が増える（上下動が減って、着いている時間が延びる）と、アプリは「腰が沈んで…」と言う。崩れる前には言わない', () => {
    // 模擬データは、ばね・質量の形なので、同じピッチで上下動を 9cm → 7cm にすると、接地の割合が約2割増える
    const { run, said } = feedAll(after({ bounceCm: 7 }))
    const late = run.coach.samples.slice(-30)
    expect(Math.min(...late.map((s) => s.values.contact ?? 0))).toBeGreaterThan(PHONE_LIMITS.contact.cue)
    const c = said.filter((s) => s.text === PHRASES.phoneSink)
    expect(c.length).toBeGreaterThanOrEqual(1)
    expect(c[0].t).toBeGreaterThan(1240) // feedAll の時刻は 1000 から
    expect(texts(said)).not.toContain(PHONE_CUE.bounce)
    expect(texts(said)).not.toContain(PHONE_CUE.cadence)
  }, 30000)

  it('ふつうに走り続けるだけなら、声にしたとして通しても、上下動・接地の声はかけない', () => {
    const { said } = feedAll(after({}), 1000, ALL)
    expect(texts(said)).not.toContain(PHONE_CUE.bounce)
    expect(texts(said)).not.toContain(PHONE_CUE.contact)
    expect(texts(said)).not.toContain(PHONE_CUE.cadence)
  }, 30000)

  it('ピッチが落ちている間は、接地の割合が線より増えても、アプリはピッチの声だけ（接地は判定しない）', () => {
    // 上下動を 9cm → 7cm（同じピッチなら接地の割合が約2割増える）にし、同時にピッチも 172 → 155（約10%）に落とす
    const data = after({ cadence: 155, bounceCm: 7 })
    const { run, said } = feedAll(data)
    // 判定していれば線を越える増えであること：測った接地の割合を、基準と比べる（落とした区間の後ろ60秒、4秒の窓）
    const ref = run.analyzer.ref!.duty
    const rises: number[] = []
    for (let t = 270; t < 330; t += 5) {
      const e = estimate(data.filter((m) => m.t >= t - 4 && m.t < t))
      if (e) rises.push(((dutyOf(e) - ref) / ref) * 100)
    }
    expect(rises.length).toBeGreaterThan(5)
    expect(Math.min(...rises)).toBeGreaterThan(PHONE_LIMITS.contact.cue)
    expect(texts(said)).toContain(PHONE_CUE.cadence)
    expect(texts(said)).not.toContain(PHONE_CUE.contact)
    const low = run.coach.samples.filter((s) => (s.values.cadence ?? 0) > PHONE_LIMITS.cadence.cue)
    expect(low.length).toBeGreaterThan(30)
    expect(low.every((s) => s.values.contact === undefined)).toBe(true)
  }, 30000)

  it('ブレーキだけが大きく崩れても、声をかけない（前と後ろの見分けを確かめるまで）', () => {
    const { run, said } = feedAll(after({ brakingMs: 0.6 }))
    const last = run.coach.samples.slice(-30)
    expect(Math.min(...last.map((s) => s.values.braking ?? 0))).toBeGreaterThan(0.15) // 崩れは測れている
    expect(texts(said)).not.toContain(PHONE_CUE.braking)
  }, 30000)

  it('ピッチが落ちて上下動も増えたときは、声にしたとして通しても、ピッチの声だけ（同じ崩れを二重に言わない）', () => {
    const { run, said } = feedAll(after({ cadence: 155, bounceCm: 11 }, { cadence: 172, bounceCm: 8, brakingMs: 0.3 }), 1000, ALL)
    expect(texts(said)).toContain(PHONE_CUE.cadence)
    expect(texts(said)).not.toContain(PHONE_CUE.bounce)
    expect(texts(said)).not.toContain(PHONE_CUE.contact)
    // ピッチが線より下がっている秒は、上下動・接地を判定していない
    const low = run.coach.samples.filter((s) => (s.values.cadence ?? 0) > 5)
    expect(low.length).toBeGreaterThan(30)
    expect(low.every((s) => s.values.bounce === undefined && s.values.contact === undefined)).toBe(true)
  }, 30000)

  it('付け方がゆるいと見えても声はかけず、記録（出来事 mount:loose・1秒ごとの loose の列・結果の looseAt）にだけ残す', () => {
    const data = simulateRun({ ...real, cadence: 172, bounceCm: 8, brakingMs: 0.3, seconds: 120, seed: 31, mount: { kind: 'loose', tiltDeg: 6, accMs: 2 } })
    const { run, said } = feedAll(data)
    expect(texts(said)).not.toContain(PHONE_CUE.loose)
    expect(run.analyzer.mount.issue).toBeNull()
    const { session, log } = run.finish()
    expect(session!.mount).toBeNull()
    expect(session!.looseAt).toBeLessThanOrEqual(25)
    expect(log.events.filter(([, e]) => e === 'mount:loose').length).toBe(1)
    const i = PHONE_SECOND_COLUMNS.indexOf('loose')
    expect(log.seconds.filter((r) => r[i] === 1).length).toBeGreaterThan(50)
    expect(log.seconds.every((r) => r[PHONE_SECOND_COLUMNS.indexOf('mount')] === 0)).toBe(true)
  }, 30000)

  it('スマホがベルトの中で少し傾いた（付け方の確認が鳴らない 10°）あとは、上下動・接地を判定しない（ピッチは判定する）', () => {
    const data = simulateRun({ ...real, cadence: 172, bounceCm: 8, brakingMs: 0.3, seconds: 330, seed: 23, mount: { kind: 'shift', at: 240, rotate: [10, 0, 0] } })
    const { run, said } = feedAll(data)
    expect(run.analyzer.mount.issue).toBeNull()
    const late = run.coach.samples.filter((s) => s.t > 260)
    expect(late.length).toBeGreaterThan(50)
    expect(late.every((s) => s.values.bounce === undefined && s.values.contact === undefined && s.values.cadence !== undefined)).toBe(true)
    expect(texts(said)).not.toContain(PHONE_CUE.bounce)
  }, 30000)
})

describe('スマホ：ピッチの声とメトロノーム', () => {
  // demoRun：172 で4分 → 158（約8%下がる）で15秒 → 172 に戻して45秒 → また 158 で1分（t は 1000 から）
  const { run, said, tones } = feedAll(demoRun())
  const cadenceSaid = said.filter((s) => s.text === PHONE_CUE.cadence)
  const ons = tones.filter((x) => x.on)
  const offs = tones.filter((x) => !x.on)

  it('ピッチが落ちたら、初めの1回だけ言葉で言い、同時にメトロノームを鳴らす（音は言い終えてから）', () => {
    expect(cadenceSaid.length).toBe(1)
    expect(cadenceSaid[0].t).toBeGreaterThan(1245)
    expect(ons[0].t).toBe(cadenceSaid[0].t)
    expect(ons[0].bars).toBe(TONE.bars)
    expect(run.tempo()).toBeCloseTo(172, 0) // テンポは走り始めの自分のピッチ
  })

  it('くり返しでは言葉を言わず、メトロノームだけを鳴らす', () => {
    expect(ons.length).toBeGreaterThanOrEqual(3)
    // 2回目の落ち込み（305秒から）でも鳴る
    expect(ons.some((x) => x.t > 1305)).toBe(true)
    expect(said.filter((s) => Object.values(PHONE_CUE).includes(s.text)).length).toBe(1)
    const tc = run.coach.cues.filter((c) => c.item === 'cadence')
    expect(tc.map((c) => c.tone ?? false)).toEqual([false, ...ons.slice(1).map(() => true)])
  })

  it('ピッチが戻ったら、メトロノームを止める（ほめる言葉も言わない）', () => {
    // 172 に戻した区間（260〜305秒）の中で止まる
    const backOff = offs.filter((x) => x.t > 1260 && x.t < 1305)
    expect(backOff.length).toBe(1)
    expect(backOff[0].t - 1260).toBeLessThan(15)
    const onBefore = ons.filter((x) => x.t < backOff[0].t).pop()!
    expect(backOff[0].t - onBefore.t).toBeLessThan(CUE.recoverWithin)
    expect(said.some((s) => (RECOVER as readonly string[]).includes(s.text))).toBe(false)
    // 鳴らしたまま次を鳴らさない：on と off が交互
    tones.forEach((x, i) => expect(x.on).toBe(i % 2 === 0))
  })

  it('鳴らした・止めたを、テンポつきで記録に残す', () => {
    const ev = run.log.events.map((e) => e[1])
    expect(ev.filter((x) => x.startsWith('tone:on:cadence:17')).length).toBe(ons.length)
    expect(ev.filter((x) => x === 'tone:off:cadence').length).toBe(offs.length)
  })
})

// 信号などで止まる直前の1〜2秒に、ピッチが一気に落ちて6秒の平均が線を越えることがある。1秒ごとの値が線の外に
// PHONE_SUSTAIN 秒続いたときだけ言う（2026-12-10 本人の決め。params.ts の PHONE_SUSTAIN、sim/result-phone-cadence-stop.md）
describe('スマホ：ピッチの声は、1秒ごとの値が線の外に PHONE_SUSTAIN 秒続いたときだけ', () => {
  const o: [number, number, number] = [90, 0, 0]
  const real = { noise: 0.5, jitter: 0.02, rollDeg: 4, yawDeg: 6, impact: 20, bounceCm: 8, brakingMs: 0.3, orientation: o }
  // 172 で4分走って基準を作り、ピッチを cadence に seconds 秒だけ落として、172 に戻す
  const withDip = (cadence: number, seconds: number) =>
    feedAll([
      ...simulateStanding({ seconds: 5, orientation: o, noise: 0.05 }),
      ...simulateRun({ ...real, cadence: 172, seconds: 240, seed: 11, t0: 5 }),
      ...simulateRun({ ...real, cadence, seconds, seed: 12, t0: 245 }),
      ...simulateRun({ ...real, cadence: 172, seconds: 40, seed: 13, t0: 245 + seconds }),
    ])
  const cue = PHONE_LIMITS.cadence.cue
  // ピッチを判定した秒の、1秒ごとの値（基準からの下がり %）から：線の外に続いたいちばん長い秒数（判定しなかった秒は飛ばす。しくみの
  // sustained と同じ数え方）、線の外の最初の秒、6秒（CUE.window）の平均のいちばん大きい値
  function shape(run: PhoneRun) {
    const ss = run.coach.samples.filter((s) => s.values.cadence !== undefined).map((s) => ({ t: s.t, v: s.values.cadence! }))
    let longest = 0
    let from: number | null = null
    for (const s of ss) {
      from = s.v > cue ? (from ?? s.t) : null
      if (from !== null) longest = Math.max(longest, s.t - from + 1)
    }
    const means = ss.map((s) => {
      const w = ss.filter((x) => x.t > s.t - CUE.window && x.t <= s.t)
      return w.reduce((a, x) => a + x.v, 0) / w.length
    })
    return { longest, firstOver: ss.find((s) => s.v > cue)?.t ?? null, maxMean: Math.max(...means) }
  }

  it.each([
    [140, 3],
    [130, 2],
    [135, 2],
  ])('ピッチが %i に %i 秒だけ落ちる（1秒ごとの値が線の外に2〜4秒）と、6秒の平均が線を越えても、声もメトロノームも出さない', (cadence, seconds) => {
    const { run, said, tones } = withDip(cadence, seconds)
    const s = shape(run)
    // 待たなければ声が出る落ち込みであること（6秒の平均が線を越えた）と、線の外が PHONE_SUSTAIN 秒に届かないこと
    expect(s.maxMean).toBeGreaterThan(cue)
    expect(s.longest).toBeGreaterThanOrEqual(2)
    expect(s.longest).toBeLessThan(PHONE_SUSTAIN)
    expect(said.filter((x) => x.text === PHONE_CUE.cadence)).toEqual([])
    expect(tones.filter((x) => x.on)).toEqual([])
  }, 30000)

  it('ピッチが落ちたままなら、線の外が PHONE_SUSTAIN 秒続いたところで1回言い、メトロノームを鳴らす', () => {
    const { run, said, tones } = withDip(158, 20)
    const s = shape(run)
    expect(s.longest).toBeGreaterThanOrEqual(15)
    expect(said.filter((x) => x.text === PHONE_CUE.cadence).length).toBe(1)
    expect(tones.filter((x) => x.on).length).toBeGreaterThanOrEqual(1)
    const c = run.coach.cues.filter((x) => x.item === 'cadence')
    expect(c.length).toBeGreaterThanOrEqual(1)
    // 線の外の最初の秒から数えて PHONE_SUSTAIN 秒目より前には言わない
    expect(c[0].t - s.firstOver! + 1).toBeGreaterThanOrEqual(PHONE_SUSTAIN)
  }, 30000)
})

// 接地の声も、ピッチと同じく、6秒の平均が線を越え、1秒ごとの値が線の外に PHONE_SUSTAIN 秒続いたときだけ。
// 見る役（analyzer.ts）の1秒の値をここで決めて、アプリと同じ PhoneRun のしくみ（声にする項目・続く秒・一度に1つ）に通す
describe('スマホ：接地の声は、1秒ごとの値が線の外に PHONE_SUSTAIN 秒続いたときだけ', () => {
  const texts = (said: { text: string }[]) => said.map((s) => s.text)
  function scripted(values: (sec: number) => Values<PhoneItem>, seconds = 120, lines?: CueLines) {
    const run = new PhoneRun({ perfMs: 0, epochMs: 1_760_000_000_000 }, { userAgent: 'test', intervalMs: 20 }, 'treadmill', undefined, undefined, lines)
    const a = run.analyzer
    a.feed = () => {
      a.moving = true
    }
    a.second = (_b, t, ctx) => {
      const v = values(Math.round(t))
      const sample: PhoneSample = { t, cadence: 172, bounceCm: 8, brakingMs: 0.3, score: ctx.score(v), quiet: ctx.quiet, mount: null, values: v }
      return { sample, values: v, ready: true }
    }
    const said: { t: number; text: string }[] = []
    for (let i = 0; i <= seconds * 50; i++) for (const e of run.feed({ t: i / 50, ax: 0, ay: 0, az: 9.8 })) if (e.type === 'speak') said.push({ t: i / 50, text: e.text })
    return { run, said }
  }
  // 60秒から n 秒だけ、接地の値を v にする（ほかの秒は 0。ピッチはずっと 0）
  const rise = (n: number, v: number) => scripted((s) => ({ cadence: 0, contact: s >= 60 && s < 60 + n ? v : 0 }))

  it('線（12%）の外に PHONE_SUSTAIN 秒続くと、1回だけ「腰が沈んで…」と言う。5秒目より前には言わない', () => {
    const { run, said } = rise(PHONE_SUSTAIN, 20)
    const c = said.filter((s) => s.text === PHRASES.phoneSink)
    expect(c.length).toBe(1)
    expect(c[0].t).toBeGreaterThanOrEqual(60 + PHONE_SUSTAIN - 1)
    expect(run.coach.cues.filter((x) => x.item === 'contact').length).toBe(1)
    expect(texts(said)).not.toContain(PHONE_CUE.cadence)
  })

  it('つまみの真ん中はふつうの線、端は決めた線で、右ほど大きい', () => {
    expect(cueLines()).toEqual({ cadence: PHONE_LIMITS.cadence.cue, contact: PHONE_LIMITS.contact.cue })
    const all = (k: 'cadence' | 'contact') => [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => cueLine(k, x))
    expect(all('cadence')).toEqual([4, 4.25, 4.5, 4.75, 5, 5.75, 6.5, 7.25, 8])
    expect(all('contact')).toEqual([10, 10.5, 11, 11.5, 12, 12.75, 13.5, 14.25, 15])
  })

  it('腰の沈みのつまみで、声の線が変わる', () => {
    const speaks = (v: number, step: number) => scripted((s) => ({ cadence: 0, contact: s >= 60 && s < 90 ? v : 0 }), 120, cueLines({ contact: step })).said.some((x) => x.text === PHRASES.phoneSink)
    expect([9.5, 10.2, 11, 13, 16].map((v) => speaks(v, -4))).toEqual([false, true, true, true, true])
    expect([11, 13, 16].map((v) => speaks(v, 0))).toEqual([false, true, true])
    expect([11, 13, 16].map((v) => speaks(v, 4))).toEqual([false, false, true])
  })

  it('ピッチのつまみで、声の線が変わる。腰の沈みを判定するかの線（5%）は変わらない', () => {
    const speaks = (v: number, step: number) => scripted((s) => ({ cadence: s >= 60 && s < 90 ? v : 0 }), 120, cueLines({ cadence: step })).said.some((x) => x.text === PHONE_CUE.cadence)
    expect([3.8, 4.4, 6, 9].map((v) => speaks(v, -4))).toEqual([false, true, true, true])
    expect([4.4, 6, 9].map((v) => speaks(v, 0))).toEqual([false, true, true])
    expect([4.4, 6, 9].map((v) => speaks(v, 4))).toEqual([false, false, true])
    // 本物の計算で：4分ふつうに走ったあと、ピッチだけ約 6.4% 下げる。線を 8% にして声が出なくても、その間は接地を判定しない
    const real = { noise: 0.5, jitter: 0.02, rollDeg: 4, yawDeg: 6, impact: 20, orientation: [90, 0, 0] as [number, number, number], bounceCm: 8, brakingMs: 0.3 }
    const data = [...simulateRun({ ...real, cadence: 172, seconds: 240, seed: 41 }), ...simulateRun({ ...real, cadence: 161, seconds: 60, seed: 42, t0: 240 })]
    const contactSecs = (step: number) => {
      const run = new PhoneRun({ perfMs: 0, epochMs: 0 }, { userAgent: 'test', intervalMs: 20 }, 'treadmill', undefined, undefined, cueLines({ cadence: step }))
      for (const m of data) run.feed(m)
      const late = run.coach.samples.filter((s) => s.t > 250 && s.values.cadence !== undefined)
      expect(late.length).toBeGreaterThan(30)
      expect(Math.min(...late.map((s) => s.values.cadence!))).toBeGreaterThan(5)
      return late.filter((s) => s.values.contact !== undefined).length
    }
    expect([-4, 0, 4].map(contactSecs)).toEqual([0, 0, 0])
  }, 60000)

  it('線の外が4秒だけなら、6秒の平均が線を大きく越えても言わない', () => {
    const { run, said } = rise(4, 40)
    expect((40 * 4) / CUE.window).toBeGreaterThan(PHONE_LIMITS.contact.cue)
    expect(said.filter((s) => s.text === PHRASES.phoneSink)).toEqual([])
    expect(run.coach.cues.some((x) => x.item === 'contact')).toBe(false)
  })
})

describe('スマホ：走り始めの基準を後ろへ置き換える', () => {
  it('仮の基準（30秒〜3分）で始め、5〜12分の平均ができたら置き換える。その間の崩れた秒は入れない', () => {
    const o: [number, number, number] = [90, 0, 0]
    const real = { noise: 0.5, jitter: 0.02, rollDeg: 4, yawDeg: 6, impact: 20, bounceCm: 8, brakingMs: 0.3, orientation: o }
    const data = [
      // 走り出しは少し速いピッチ。5分からは落ち着いた 168、途中でわざと 155 に落とす（入れない）
      ...simulateRun({ ...real, cadence: 174, seconds: 300, seed: 31 }),
      ...simulateRun({ ...real, cadence: 168, seconds: 150, seed: 32, t0: 300 }),
      ...simulateRun({ ...real, cadence: 155, seconds: 60, seed: 33, t0: 450 }),
      ...simulateRun({ ...real, cadence: 168, seconds: 250, seed: 34, t0: 510 }),
    ]
    const { run } = feedAll(data)
    const a = run.analyzer
    expect(a.refLater).toBe(true)
    expect(a.refLaterAt).toBeGreaterThan(PHONE_REF.laterTo)
    expect(a.ref!.cadence).toBeCloseTo(168, 0)
    expect(run.tempo()).toBeCloseTo(168, 0)
    const later = run.log.events.find((e) => e[1].startsWith('ref:later:'))!
    expect(Number(later[1].split(':')[2])).toBeCloseTo(168, 0)
    const { session } = run.finish()
    expect(session!.refLater).toBe(true)
  })

  it('12分まで走らなければ、仮の基準のまま', () => {
    const { run } = feedAll(demoRun())
    expect(run.analyzer.refLater).toBe(false)
    expect(run.analyzer.ref).not.toBeNull()
  })
})
