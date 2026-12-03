import { nativeCall, onNative } from './appHost'

// iPhone アプリの中の声とメトロノーム：ウェブの画面では鳴らさず、アプリの側の音（ios/RunFormCoach/RunFormCoach/Sound.swift）に頼む。
// voice.ts・metronome.ts が、アプリの中（appHost.ts の nativeHost()）のときだけここを使う。Safari では使わない。
//
// わけ：アプリの中のウェブの画面が音を鳴らす（Web Audio・audio 要素・読み上げ・navigator.audioSession.type = 'playback'）と、
// ウェブの画面の側の音の種類（混ぜない playback）で、ほかのアプリの音（Brave の YouTube・音楽）を止める見込みが高い
// （WebKit は WKWebView の音を別の入れ物で鳴らし、アプリの側の mixWithOthers は効かない）。アプリの側の音なら、声の間だけ下げて（duck）戻せる。
//
// 話しているか（voiceBusy・voicePending）は、アプリの側から届く知らせ（'sound'）で決める。頼んだ直後は、まだ知らせが来ていないので
// 「話している」とみなす（カメラ版の直立の基準は、案内を言い終えてから測るため）。頼みに番号（seq）を付け、アプリの側が受けた番号（ack）が
// それより古い知らせは使わない（頼む前に出た「終わった」の知らせで、話している印を消さないため）。

// アプリの側の音の様子（Sound.swift の state）
// 音の種類の切り替え（audio:duck・audio:unduck など。走りの記録に残す）の知らせは { ev } だけで、様子は付かない
export interface SoundState {
  ack: number // アプリの側が最後に受けたウェブの画面の頼みの番号
  busy: boolean // 話している（言い終えて1秒まで）
  pending: boolean // 話している・待たせている言葉がある
  metronome: boolean
  bpm?: number
}

// 知らせが途絶えたとき（アプリの側が答えない）に、話している扱いをやめるまで
export const STALE_MS = 30_000

// 番号は開いた時刻（ms）から数える。ページを開き直しても、アプリの側に残っている前のページの番号より大きくするため
let seq = Date.now()
let st: SoundState = { ack: 0, busy: false, pending: false, metronome: false }
let lastAt = -Infinity // 最後に頼んだ・知らせを受けた時刻
const evListeners = new Set<(text: string) => void>()

function apply(s: SoundState | { ev: string }) {
  if ('ev' in s && typeof s.ev === 'string') {
    for (const f of evListeners) f(s.ev)
    return
  }
  // 頼んだあとに出た知らせだけ使う
  if (!('ack' in s) || typeof s.ack !== 'number' || s.ack < seq) return
  st = { ...s }
  lastAt = performance.now()
}

onNative('sound', (p) => apply(p as SoundState))

const fresh = () => performance.now() - lastAt < STALE_MS

export const appVoiceBusy = () => st.busy && fresh()
export const appVoicePending = () => st.pending && fresh()

// 頼む。答え（頼みを受けたあとの様子）でも様子を決め直す。届かなければ、その頼みで決めた様子を戻す
function send(cmd: string, args: Record<string, unknown>, guess: Partial<SoundState>) {
  const n = ++seq
  st = { ...st, ...guess, ack: n }
  lastAt = performance.now()
  nativeCall<SoundState>(cmd, { ...args, seq: n })
    .then((s) => {
      if (s && typeof s === 'object') apply(s)
    })
    .catch(() => {
      if (seq === n) st = { ...st, busy: false, pending: false, metronome: false }
    })
}

// 声：言葉と音声ファイルの id（phrases.ts の phraseId）と声の種類を渡す
export function appSay(text: string, id: string | null, voice: string) {
  send('say', { text, id, voice }, { busy: true, pending: true })
}

export function appStopVoice() {
  send('voiceStop', {}, { busy: false, pending: false })
}

// 音の種類の切り替えの知らせ（カメラ版の走りの記録の events に残すため）
export function onAppSoundEvent(f: (text: string) => void): () => void {
  evListeners.add(f)
  return () => {
    evListeners.delete(f)
  }
}

// メトロノーム（metronome.ts の Metronome と同じ使い方）。声の間は鳴らさないのも、アプリの側で同じ決まり
export class AppMetronome {
  private on = false
  private tempo = 0

  get playing() {
    return this.on && st.metronome !== false
  }
  get bpm() {
    return this.playing ? this.tempo : 0
  }

  start(bpm: number, bars: number): boolean {
    if (!(bpm > 0) || bars <= 0) {
      this.stop()
      return false
    }
    this.on = true
    this.tempo = bpm
    send('metronome', { on: true, bpm, bars }, { metronome: true, bpm })
    return true
  }

  stop() {
    if (!this.on && !st.metronome) return
    this.on = false
    this.tempo = 0
    send('metronome', { on: false }, { metronome: false, bpm: 0 })
  }
}

// テスト用：様子をはじめに戻す
export function resetAppSoundForTest() {
  seq = Date.now()
  st = { ack: 0, busy: false, pending: false, metronome: false }
  lastAt = -Infinity
  evListeners.clear()
}
