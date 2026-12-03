import { PHRASES, phraseId, type PhraseId } from './phrases'
import type { VoiceKind } from './voices'
import { nativeHost } from './appHost'
import { appSay, appStopVoice, appVoiceBusy, appVoicePending } from './nativeSound'

// 声は Gemini TTS で前もって作った音声ファイルを鳴らす（遅れが出ず、通信も要らない）。
// ファイルがない言葉だけ、スマホ標準の読み上げで代わりに話す。
// iPhone では、最初のタップの流れで AudioContext を動かしておく必要がある
// iPhone アプリの中（nativeHost()）では、ウェブの画面で音を一切鳴らさず、アプリの側の音に頼む（nativeSound.ts。ほかのアプリの音を止めないため）
let ctx: AudioContext | null = null
let kind: VoiceKind = 'female'
const buffers = new Map<string, AudioBuffer>()
let current: AudioBufferSourceNode | null = null
let fallbackEl: HTMLAudioElement | null = null
// 声は重ねない。話している間に来た言葉は最新の1つだけ取っておき、言い終わって1秒あけてから話す
const GAP_MS = 1000
let busyUntil = 0
// 話している間に来た言葉は順に待たせる（同じ言葉は重ねない。古い案内が溜まらないよう3つまで）
let queued: { text: string; k: VoiceKind }[] = []
let timer: ReturnType<typeof setTimeout> | null = null

// メトロノーム（metronome.ts）と同じ音の仕組みを使う。声の間は鳴らさないよう、話しているかも渡す
export const audioContext = () => ctx
// 声を話している間（言い終えて GAP_MS たつまで）か
export const voiceBusy = () => (nativeHost() ? appVoiceBusy() : performance.now() < busyUntil)
// 話している間か、まだ話す言葉が待っているか（直立の基準は、案内を言い終えてから測る）
export const voicePending = () => (nativeHost() ? appVoicePending() : voiceBusy() || queued.length > 0 || timer !== null)

// 言葉を変えて音声を作り直したとき、スマホに残った古い音声を使わないよう、言葉の中身から作った印を付ける
// （2026-11-06：胸を開く案内を直して公開したのに、iPhone では前の言葉のまま流れた）
const tag = (s: string) => {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
const url = (k: VoiceKind, id: PhraseId) => `${import.meta.env.BASE_URL}voices/${k}/${id}.m4a?v=${tag(PHRASES[id])}`

export function unlockVoice() {
  // アプリの中では何もしない：navigator.audioSession.type = 'playback'・AudioContext・audio 要素・読み上げを動かすと、
  // ウェブの画面の側の混ぜない音の種類で、ほかのアプリの音（Brave の YouTube など）を止めるため（docs/ios-app.md の罠）
  if (nativeHost()) return
  // iPhone の消音スイッチがオンでも鳴るようにする（Safari 16.4 以降の Audio Session）
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } }
    if (nav.audioSession) nav.audioSession.type = 'playback'
  } catch {
    /* 対応していないブラウザ */
  }
  // audio 要素も一度鳴らして、代わりの鳴らし方を使えるようにしておく
  try {
    fallbackEl ??= new Audio()
    fallbackEl.muted = true
    fallbackEl.play().catch(() => {})
    fallbackEl.muted = false
  } catch {
    fallbackEl = null
  }
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') ctx.resume()
    // 無音を一瞬鳴らして、以後の再生を許可させる
    const b = ctx.createBuffer(1, 1, 22050)
    const s = ctx.createBufferSource()
    s.buffer = b
    s.connect(ctx.destination)
    s.start()
  } catch {
    ctx = null
  }
  if ('speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    speechSynthesis.speak(u)
  }
}

async function load(k: VoiceKind, id: PhraseId): Promise<AudioBuffer | null> {
  const key = `${k}/${id}`
  const hit = buffers.get(key)
  if (hit) return hit
  if (!ctx) return null
  try {
    const res = await fetch(url(k, id))
    if (!res.ok) return null
    const buf = await ctx.decodeAudioData(await res.arrayBuffer())
    buffers.set(key, buf)
    return buf
  } catch {
    return null
  }
}

// 走り出す前に、その声の全部の言葉を読み込んでおく
export async function preloadVoice(k: VoiceKind) {
  kind = k
  if (nativeHost()) return // アプリの中は、アプリに入れた音声ファイルをアプリの側が鳴らす
  await Promise.all((Object.keys(PHRASES) as PhraseId[]).map((id) => load(k, id)))
}

function fallback(text: string) {
  if (!('speechSynthesis' in window)) return
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'ja-JP'
  u.rate = 1.05
  speechSynthesis.cancel()
  speechSynthesis.speak(u)
}

export function speak(text: string, k: VoiceKind = kind) {
  if (nativeHost()) return appSay(text, phraseId(text) ?? null, k)
  const now = performance.now()
  if (now < busyUntil) {
    if (!queued.some((q) => q.text === text)) queued = [...queued, { text, k }].slice(-3)
    timer ??= setTimeout(flush, busyUntil - now)
    return
  }
  const sec = say(text, k)
  busyUntil = performance.now() + sec * 1000 + GAP_MS
}

function flush() {
  timer = null
  const q = queued.shift()
  if (q) speak(q.text, q.k)
  if (queued.length) timer ??= setTimeout(flush, Math.max(0, busyUntil - performance.now()))
}

// 話し始めて、話し終わるまでのおよその秒数を返す
function say(text: string, k: VoiceKind): number {
  const guess = text.length * 0.15 // ファイルの長さが分からないときの目安
  const id = phraseId(text)
  const buf = id ? buffers.get(`${k}/${id}`) : undefined
  if (!buf || !ctx || ctx.state === 'closed') {
    // まだ読み込めていなければ、audio 要素でファイルをそのまま鳴らす。ファイルがない言葉は標準の読み上げ
    if (id && playFile(k, id)) {
      if (ctx) load(k, id)
      return guess
    }
    fallback(text)
    return guess
  }
  if (ctx.state !== 'running') {
    // 止まっていて起こせないときは、audio 要素で鳴らす
    ctx.resume().catch(() => {})
    if (id && playFile(k, id)) return buf.duration
  }
  play(buf)
  return buf.duration
}

function playFile(k: VoiceKind, id: PhraseId) {
  if (!fallbackEl) return false
  fallbackEl.src = url(k, id)
  fallbackEl.play().catch(() => {})
  return true
}

function play(buf: AudioBuffer) {
  if (!ctx) return
  // iPhone は画面の切り替えなどで音の仕組みが止まることがあるので、起こし直す
  if (ctx.state !== 'running') ctx.resume().catch(() => {})
  try {
    current?.stop()
  } catch {
    /* すでに止まっている */
  }
  const s = ctx.createBufferSource()
  s.buffer = buf
  s.connect(ctx.destination)
  s.start()
  current = s
}

export function stopVoice() {
  if (nativeHost()) return appStopVoice()
  queued = []
  if (timer) clearTimeout(timer)
  timer = null
  busyUntil = 0
  try {
    current?.stop()
  } catch {
    /* すでに止まっている */
  }
  fallbackEl?.pause()
  if ('speechSynthesis' in window) speechSynthesis.cancel()
}
