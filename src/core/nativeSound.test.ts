import { afterEach, describe, expect, it, vi } from 'vitest'

// iPhone アプリの中（window.webkit.messageHandlers.rfc がある）の声とメトロノーム（nativeSound.ts）を、作り物のアプリの側で確かめる。
// ・ウェブの画面で音に触らない（navigator.audioSession・AudioContext・audio 要素・読み上げ）
// ・声とメトロノームはアプリの側への頼みになる
// ・話しているか（voiceBusy・voicePending）は、頼んだ直後から「話している」で、アプリの側の知らせで終わる。頼む前に出た古い知らせでは終わらない

interface Sent {
  cmd: string
  seq: number
  [k: string]: unknown
}

async function inApp(reply: (m: Sent) => unknown = () => null) {
  vi.resetModules()
  const sent: Sent[] = []
  const touched: string[] = []
  const nav = {
    audioSession: {
      set type(v: string) {
        touched.push(`audioSession=${v}`)
      },
    },
  }
  const win = {
    webkit: { messageHandlers: { rfc: { postMessage: (m: Sent) => (sent.push(m), Promise.resolve(reply(m))) } } },
    speechSynthesis: { speak: () => touched.push('speechSynthesis') },
  } as Record<string, unknown>
  vi.stubGlobal('window', win)
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('AudioContext', function () {
    touched.push('AudioContext')
  })
  vi.stubGlobal('Audio', function () {
    touched.push('Audio')
  })
  const voice = await import('./voice')
  const metro = await import('./metronome')
  const ns = await import('./nativeSound')
  const push = (p: Record<string, unknown>) => (win.__rfcNative as { on: (t: string, p: unknown) => void }).on('sound', p)
  return { voice, metro, ns, sent, touched, push }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('アプリの中の声（nativeSound）', () => {
  it('頼みの番号は、ページを開き直しても前のページより大きい（アプリの側の ack は前のページの番号のまま残るため）', async () => {
    const a = await inApp()
    a.voice.speak('一つ目')
    const before = a.sent[0].seq
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5)
    const b = await inApp()
    b.voice.speak('一つ目')
    expect(b.sent[0].seq).toBeGreaterThan(before)
  })

  it('unlockVoice・preloadVoice はウェブの画面の音に触らない', async () => {
    const { voice, sent, touched } = await inApp()
    voice.unlockVoice()
    await voice.preloadVoice('female')
    expect(touched).toEqual([])
    expect(sent).toEqual([])
  })

  it('speak はアプリの側に言葉・音声の id・声の種類を頼み、頼んだ直後から話している扱い', async () => {
    const { voice, sent, touched } = await inApp()
    const { PHRASES, phraseId } = await import('./phrases')
    voice.speak(PHRASES.sample, 'female')
    expect(touched).toEqual([])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ cmd: 'say', text: PHRASES.sample, id: phraseId(PHRASES.sample), voice: 'female' })
    expect(typeof sent[0].seq).toBe('number')
    expect(voice.voiceBusy()).toBe(true)
    expect(voice.voicePending()).toBe(true)
  })

  it('音声ファイルのない言葉は id を null で頼む（アプリの側が端末の読み上げで言う）', async () => {
    const { voice, sent } = await inApp()
    voice.speak('ためしの言葉ではない文')
    expect(sent[0]).toMatchObject({ cmd: 'say', id: null })
  })

  it('頼む前に出た「終わった」の知らせでは、話している印を消さない。受けたあとの知らせで消す', async () => {
    const { voice, push, sent } = await inApp()
    voice.speak('一つ目')
    const n = sent[0].seq
    push({ ack: n - 1, busy: false, pending: false, metronome: false }) // 頼みを受ける前の知らせ
    expect(voice.voicePending()).toBe(true)
    push({ ack: n, busy: true, pending: true, metronome: false })
    expect(voice.voiceBusy()).toBe(true)
    push({ ack: n, busy: false, pending: true, metronome: false }) // 言い終えたが、待たせた言葉がある
    expect(voice.voiceBusy()).toBe(false)
    expect(voice.voicePending()).toBe(true)
    push({ ack: n, busy: false, pending: false, metronome: false })
    expect(voice.voicePending()).toBe(false)
  })

  it('頼みの答え（受けたあとの様子）でも決め直す', async () => {
    const { voice } = await inApp((m) => ({ ack: m.seq, busy: false, pending: false, metronome: false }))
    voice.speak('一つ目')
    expect(voice.voicePending()).toBe(true)
    await flush()
    expect(voice.voicePending()).toBe(false)
  })

  it('アプリの側に届かなければ、話している印を戻す', async () => {
    vi.resetModules()
    const win = { webkit: { messageHandlers: { rfc: { postMessage: () => Promise.reject(new Error('unknown cmd')) } } } }
    vi.stubGlobal('window', win)
    const voice = await import('./voice')
    voice.speak('一つ目')
    expect(voice.voicePending()).toBe(true)
    await flush()
    expect(voice.voicePending()).toBe(false)
  })

  it('知らせが STALE_MS 来なければ、話している扱いをやめる', async () => {
    const { voice, ns } = await inApp()
    const t0 = performance.now()
    const now = vi.spyOn(performance, 'now').mockReturnValue(t0)
    voice.speak('一つ目')
    expect(voice.voicePending()).toBe(true)
    now.mockReturnValue(t0 + ns.STALE_MS + 1)
    expect(voice.voicePending()).toBe(false)
  })

  it('stopVoice はアプリの側に止めるよう頼み、すぐに話していない扱い', async () => {
    const { voice, sent } = await inApp()
    voice.speak('一つ目')
    voice.stopVoice()
    expect(sent.map((m) => m.cmd)).toEqual(['say', 'voiceStop'])
    expect(voice.voicePending()).toBe(false)
  })

  it('音の種類の切り替え（audio:duck など）を受け取れる（カメラ版の記録へ）', async () => {
    const { ns, push } = await inApp()
    const got: string[] = []
    const off = ns.onAppSoundEvent((t) => got.push(t))
    push({ ev: 'audio:duck other:1' })
    push({ ev: 'audio:unduck other:1' })
    off()
    push({ ev: 'audio:mix other:1' })
    expect(got).toEqual(['audio:duck other:1', 'audio:unduck other:1'])
  })

  it('切り替えの知らせ（ev だけ）では、話している印を変えない', async () => {
    const { voice, push, sent } = await inApp()
    voice.speak('一つ目')
    push({ ack: sent[0].seq, busy: true, pending: true, metronome: false })
    push({ ev: 'audio:duck other:0' })
    expect(voice.voicePending()).toBe(true)
  })
})

describe('アプリの中のメトロノーム', () => {
  it('アプリの側に鳴らす・止めるを頼む。Web Audio は作らない', async () => {
    const { metro, ns, sent, touched } = await inApp()
    expect(metro.metronome).toBeInstanceOf(ns.AppMetronome)
    expect(metro.metronome.start(170, 4)).toBe(true)
    expect(metro.metronome.playing).toBe(true)
    expect(metro.metronome.bpm).toBe(170)
    metro.metronome.stop()
    expect(metro.metronome.playing).toBe(false)
    expect(sent.map((m) => [m.cmd, m.on])).toEqual([
      ['metronome', true],
      ['metronome', false],
    ])
    expect(sent[0]).toMatchObject({ bpm: 170, bars: 4 })
    expect(touched).toEqual([])
  })

  it('数え終わってアプリの側が止まったら、鳴っていない扱い', async () => {
    const { metro, push, sent } = await inApp()
    metro.metronome.start(170, 1)
    push({ ack: sent[0].seq, busy: false, pending: false, metronome: false })
    expect(metro.metronome.playing).toBe(false)
  })

  it('ウェブと同じく、小節が0以下なら鳴らさない', async () => {
    const { metro, sent } = await inApp()
    expect(metro.metronome.start(170, 0)).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('Safari（アプリの外）', () => {
  it('ウェブのメトロノーム（Web Audio）のまま', async () => {
    vi.resetModules()
    const metro = await import('./metronome')
    expect(metro.metronome).toBeInstanceOf(metro.Metronome)
  })
})
