// 仮想実験（腰スマホのピッチの声を、止まる直前に出さないために、少し待つ・速さと歩を確かめ直す）の道具。使うのは sim/phone-cadence-stop.sim.ts
//   1回目：外で走った記録を、アプリと同じ見る役と声のしくみに通す（sim/phone-cadence-speed-lib.ts の RecAnalyzer）。
//     そのうえで、1秒ごとに「直近 2.6 秒だけで見ても走っているか」（いまのアプリにはない、速い見分け）を足して残す
//   2回目：1回目の1秒ごとの値を、決まりごと（待つ秒数 sustain・言う秒の速さの確かめ・言う秒の歩の確かめ）で、もう一度しくみに通す。
//     判定の値（いまの ±10% の速さの止め）は、どの決まりも同じ。変えるのは「言うか」だけ（しくみの defer で、その秒の声を止める）
import { PHONE_LIMITS, PHONE, SPEED } from '../src/modes/phone/params'
import { RUNNING } from '../src/core/params'
import { CueEngine, type SecondContext, type SecondOut, type Values } from '../src/core/engine'
import { PHONE_ITEMS, PHONE_SAY, type PhoneItem, type PhoneSample } from '../src/modes/phone/analyzer'
import { estimate, isRunning, type PhoneMeasure } from '../src/modes/phone/signal'
import { ENGINE_OPTS, LoggedSpeed, RecAnalyzer, type Run, type Sec } from './phone-cadence-speed-lib'
import type { SpeedTrack } from '../src/modes/phone/speed'

export const SHORT_WIN = PHONE.minWindow + 0.1 // 速い見分けの長さ（秒）。estimate が値を出すいちばん短い長さ（PHONE.minWindow）に少し足した

// ---- 1回目 ----
export interface StopSec extends Sec { short: boolean } // 直近 SHORT_WIN 秒だけで見ても走っているか
class StopRec extends RecAnalyzer {
  override second(bucket: PhoneMeasure[], t: number, ctx: SecondContext<PhoneItem>): SecondOut<PhoneSample, PhoneItem> | null {
    const out = super.second(bucket, t, ctx)
    if (!out) return out
    const buf = (this as unknown as { buf: PhoneMeasure[] }).buf
    const end = buf.length ? buf[buf.length - 1].t : 0
    ;(this.secs[this.secs.length - 1] as StopSec).short = isRunning(estimate(buf.filter((m) => m.t >= end - SHORT_WIN)), RUNNING.runSpm)
    return out
  }
}
// gps が false なら、トレッドミルと同じく速さを渡さない（速さで止めない）
export function replayStopApp(run: Run, gps = true): { secs: StopSec[]; cues: number[] } {
  const an = new StopRec()
  an.speed = gps ? (new LoggedSpeed(run.gps) as unknown as SpeedTrack) : null
  const coach = new CueEngine(an, ENGINE_OPTS)
  for (const m of run.ms) {
    an.feed(m)
    coach.update({ t: m.t, present: true, moving: an.moving, m })
  }
  return { secs: an.secs as StopSec[], cues: coach.cues.filter((c) => c.item === 'cadence').map((c) => c.t) }
}

// ---- 止まったところ ----
// 基準ができたあと、走っている秒（ピッチが出た秒）が、記録の時刻で gap 秒以上途切れたところ。走りの終わり（記録の最後まで gap 秒以上ある）も数える
// minV：途切れた間の GPS のならした速さのいちばん小さい値（本当に止まったかの手がかり。値の途切れでないか）
export interface Stop { t: number; tRaw: number; len: number; minV: number | null; judged: boolean }
export function findStops(run: Run, secs: Sec[], gap = 5): Stop[] {
  const live = secs.filter((s) => s.refCad !== null && s.cad !== null)
  const end = run.ms.length ? run.ms[run.ms.length - 1].t : 0
  const out: Stop[] = []
  for (let i = 0; i < live.length; i++) {
    const s = live[i]
    const next = i + 1 < live.length ? live[i + 1].tRaw : end
    if (next - s.tRaw < gap) continue
    const vs = run.gps.filter((g) => g.used && g.speed !== null && g.t > s.tRaw && g.t <= next).map((g) => g.speed!)
    // 止まる前の 10 秒に、ピッチを判定した秒があったか（なければ、どの決まりでも声は出ない）
    const judged = live.some((x) => x.t > s.t - 10 && x.t <= s.t && x.values.cadence !== undefined)
    out.push({ t: s.t, tRaw: s.tRaw, len: next - s.tRaw, minV: vs.length ? Math.min(...vs) : null, judged })
  }
  return out
}

// ---- 2回目：決まりごと ----
// sustain：1秒ごとの値が線の外に、この秒数続いたときだけ（しくみの sustain）
// speedX：言う秒の GPS のならした速さが、基準の速さより、また sustain 秒前の速さより、この割合より下がっていたら言わない（null なら見ない）
// short：言う秒に、直近 SHORT_WIN 秒だけで見ても走っていなければ言わない
export interface StopRule { key: string; sustain: number; speedX: number | null; short: boolean }
export interface Inject { from: number; to: number; cad: number; speed: number }
export interface Rec { t: number; value: number | undefined } // しくみの記録と同じ秒（1回目の時刻）。value はピッチの判定の値

// その秒の値に崩れを入れたピッチ・速さ
const injected = (s: Sec, inj: Inject | null) => {
  const on = !!inj && s.t >= inj.from && s.t < inj.to
  return { cad: s.cad === null ? null : s.cad * (on ? inj!.cad : 1), v: s.v === null ? null : s.v * (on ? inj!.speed : 1) }
}

class StopAnalyzer {
  items = PHONE_ITEMS
  say = PHONE_SAY
  recs: Rec[] = []
  offset: number | null = null
  private until = -1e9
  private byT: Map<number, StopSec>
  constructor(secs: StopSec[], private rule: StopRule, private inj: Inject | null, private gps: boolean) {
    this.byT = new Map(secs.map((s) => [s.t, s]))
  }
  second(bucket: StopSec[], t: number): SecondOut<null, PhoneItem> | null {
    const s = bucket[bucket.length - 1]
    if (!s) return null
    this.offset ??= t - s.t
    const values: Values<PhoneItem> = { ...s.values }
    delete values.cadence
    const value = this.cadence(s)
    if (value !== null) {
      values.cadence = value
      if (value > PHONE_LIMITS.cadence.cue) {
        delete values.contact
        delete values.bounce
      }
    }
    this.recs.push({ t: s.t, value: value ?? undefined })
    return { sample: null, values, ready: s.ready }
  }
  // いまのアプリ（±10%・直さない）と同じ判定の値（phone-cadence-speed-lib.ts の RuleAnalyzer の (a)）
  private cadence(s: Sec): number | null {
    if (s.cad === null || s.refCad === null || s.stop) return null
    const { cad, v } = injected(s, this.inj)
    const base = s.refSpeed
    if (!this.gps) return ((s.refCad - cad!) / s.refCad) * 100 // トレッドミル：速さで止めない
    if (base === null || !(base > 0) || v === null || Math.abs(v - base) / base > SPEED.band) {
      this.until = s.t + SPEED.hold
      return null
    }
    if (s.t <= this.until) return null
    return ((s.refCad - cad!) / s.refCad) * 100
  }
  // 言う秒の確かめ（しくみが、声をかける直前に呼ぶ）。true なら、この秒は言わない
  defer(_k: PhoneItem, t: number): boolean {
    return !passCheck(this.byT, t - (this.offset ?? 0), this.rule, this.inj)
  }
}

// 言う秒 t（1回目の時刻）の確かめ。いまより後の秒は見ない
export function passCheck(byT: Map<number, StopSec>, t: number, rule: StopRule, inj: Inject | null): boolean {
  const s = byT.get(t)
  if (!s) return false
  if (rule.short && !s.short) return false
  if (rule.speedX !== null) {
    const v = injected(s, inj).v
    if (v === null || s.refSpeed === null) return false
    if (v < s.refSpeed * (1 - rule.speedX)) return false
    // sustain 秒前の速さ（その秒がなければ、その後でいちばん古い秒）
    let p: StopSec | undefined
    for (let k = t - Math.max(1, rule.sustain); k < t && !p; k++) p = byT.get(k)
    const pv = p ? injected(p, inj).v : null
    if (pv !== null && v < pv * (1 - rule.speedX)) return false
  }
  return true
}

// 1回目の秒を決まり rule（と崩れ inj）でしくみに通す。声の時刻は1回目の時刻で返す
export function replayStop(secs: StopSec[], rule: StopRule, inj: Inject | null = null, gps = true): { cues: number[]; recs: Rec[] } {
  const an = new StopAnalyzer(secs, rule, inj, gps)
  const coach = new CueEngine<StopSec, null, PhoneItem>(an, { ...ENGINE_OPTS, pause: false, sustain: rule.sustain })
  for (let k = 0; k <= 2; k++) coach.update({ t: k, present: true, moving: true })
  const byT = new Map(secs.map((s) => [s.t, s]))
  const t0 = secs[0].t
  const t1 = secs[secs.length - 1].t
  for (let t = t0; t <= t1; t++) coach.update({ t: 3 + t - t0, present: true, moving: true, m: byT.get(t) })
  const off = an.offset ?? 0
  return { cues: coach.cues.filter((c) => c.item === 'cadence').map((c) => c.t - off), recs: an.recs }
}

// 「言える秒」：しくみの静かに見守る時間・間・上限によらず、その秒に声の条件（窓の平均・続いた秒数・言う秒の確かめ）がそろった秒。
// しくみ（engine.ts の firstOver・sustained）と同じ決め方をここで書き直したもの（しくみの声がこの秒の中にあるかを、sim で確かめる）
export function eligible(recs: Rec[], secs: StopSec[], rule: StopRule, inj: Inject | null = null, line = PHONE_LIMITS.cadence.cue): number[] {
  const byT = new Map(secs.map((s) => [s.t, s]))
  const win = 6 // CUE.window
  const need = Math.ceil(win * 0.6 - 1e-9) // CUE.coverage
  const out: number[] = []
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i]
    if (r.value === undefined) continue
    const vs: number[] = []
    for (let j = i; j >= 0 && recs[j].t > r.t - win; j--) if (recs[j].value !== undefined) vs.push(recs[j].value!)
    if (vs.length < need || vs.reduce((a, b) => a + b, 0) / vs.length <= line) continue
    if (rule.sustain > 0) {
      let first: number | null = null
      let n = 0
      let prevT = r.t
      for (let j = i; j >= 0; j--) {
        const x = recs[j]
        if (prevT - x.t > 1) break
        prevT = x.t
        if (x.value === undefined) continue
        if (x.value <= line) break
        first = x.t
        n++
        if (r.t - first + 1 >= rule.sustain) break
      }
      if (!(first !== null && r.t - first + 1 >= rule.sustain && n >= Math.ceil(rule.sustain * 0.6))) continue
    }
    if (!passCheck(byT, r.t, rule, inj)) continue
    out.push(r.t)
  }
  return out
}

// 言える秒を、山（前の言える秒から 30 秒〔CUE.cooldown〕より離れたら別の山）にまとめる。山の最初の秒を返す
export function peaks(ts: number[], gap = 30): number[] {
  const out: number[] = []
  let last = -1e9
  for (const t of ts) {
    if (t - last > gap) out.push(t)
    last = t
  }
  return out
}
