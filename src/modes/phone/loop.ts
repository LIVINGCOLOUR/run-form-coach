import type { CoachEvent, CoachState } from '../../core/engine'
import { RUNNING } from '../../core/params'
import { PHRASES } from '../../core/phrases'
import type { DrillPhase } from './drill'
import type { MountIssue } from './mount'
import { FORM_TEST } from './params'
import type { PhoneRun } from './session'
import type { SpeedGate } from './speed'

// 腰スマホの走りの「1/4秒ごとの見回り」と、画面に出す値（Hud）。
// ウェブの走る画面（screens/PhoneLive.tsx）と、iPhone アプリの中の計算（native/core.ts。JavaScriptCore で動く）の両方で使う。
// 画面（React）にも音（Web Audio）にも触らない。声とメトロノームを鳴らす・終える・画面を書き換えるのは呼んだ側

// 走る画面に出す値
export interface Hud {
  state: CoachState
  elapsed: number
  quiet: boolean
  caption: string
  cadence: number | null // 直近の1秒のピッチ
  refCadence: number | null
  refLater: boolean // 基準を5〜12分の平均に置き換えた
  tone: boolean // メトロノームを鳴らしている
  tempo: number | null // 鳴らしているテンポ
  practiceBase: number | null // 練習：自分のピッチ
  bounceCm: number | null
  brakingMs: number | null
  cadences: (number | null)[]
  mount: MountIssue | null
  hz: number // 1秒に届いたセンサーの値の数
  gyro: boolean
  wake: boolean
  noData: boolean // 値がしばらく届いていない
  speed: number | null // GPS のならした速さ（m/s）
  refSpeed: number | null
  gate: SpeedGate | null // 速さで判定を止めている理由
  gpsError: number | null // 位置が取れない理由（1=許可されていない、2=取れない、3=時間切れ）
  drill: { phase: DrillPhase; remaining: number; next: DrillPhase | null; n: number; of: number; lab: boolean } | null // 崩しの撮影・答えつきの記録：いまの段
}

// 呼んだ側だけが知っている値（鳴らしている音・届いた数・画面が消えないか・位置の誤り）
export interface HudHost {
  caption: string // いま字幕に出す言葉（6秒たったら空）
  tone: boolean
  tempo: number | null
  hz: number
  wake: boolean
  gpsError: number | null
}

export interface LoopStep {
  events: CoachEvent[] // しくみと誘導の知らせ（speak は声に、tone はメトロノームに、state の ended は終える）
  say: string | null // 呼んだ側が言って、記録にも残す言葉（テストの終わり・走り出しを待つ案内）
  finish: boolean // 終える
}

export class PhoneLoop {
  readonly run: PhoneRun
  private readonly t0: number
  private lastWait: number

  // t0：走りを始めた時刻（センサーの値と同じ時計の秒）
  constructor(run: PhoneRun, t0: number) {
    this.run = run
    this.t0 = t0
    this.lastWait = t0
  }

  // 1/4秒ごとに呼ぶ。値が途切れたことに気づかせ、崩しの撮影・答えつきの記録の誘導を進め、終えるかを決める
  step(t: number): LoopStep {
    const run = this.run
    const events = run.tick(t)
    // しくみが終わった（値が長く途切れた）ら、ここで終える（誘導は進めない）
    if (events.some((e) => e.type === 'state' && e.state === 'ended')) return { events, say: null, finish: true }
    const coach = run.coach
    // 崩しの撮影：誘導の言葉と区間の印。最後まで進んだら終える（終わりの言葉は guide が出す）
    const drill = run.drill
    if (drill) {
      events.push(...run.guide(t))
      // 答えつきの記録は自由走に入ると終わりがない（本人が長押しで終える）。done になるのは崩しの撮影と、答えつきの記録の付け方の区間（最後まで進んだとき）
      if (drill.at(t).done) return { events, say: null, finish: true }
    }
    // テスト：決まった長さを走ったら終える
    if (run.kind === 'test' && coach.state === 'running' && coach.active >= FORM_TEST.seconds) return { events, say: PHRASES.testDone, finish: true }
    // 走り出すのを待っている間は、黙ったままにしない（値が届いているときだけ）
    if (!drill && coach.state === 'waiting' && run.analyzer.connected(t) && t - this.lastWait > RUNNING.waitRepeat) {
      this.lastWait = t
      return { events, say: PHRASES.waitRun, finish: false }
    }
    return { events, say: null, finish: false }
  }

  // 画面に出す値
  hud(t: number, h: HudHost): Hud {
    const run = this.run
    const coach = run.coach
    const drill = run.drill
    const ss = coach.samples
    const last = ss[ss.length - 1]
    return {
      state: coach.state,
      elapsed: coach.active,
      quiet: coach.quiet,
      caption: h.caption,
      cadence: last?.cadence ?? (run.analyzer.moving ? run.analyzer.last?.cadence ?? null : null),
      refCadence: run.analyzer.ref?.cadence ?? null,
      refLater: run.analyzer.refLater,
      tone: h.tone,
      tempo: h.tempo,
      practiceBase: run.practice?.base ?? null,
      bounceCm: last?.bounceCm ?? null,
      brakingMs: last?.brakingMs ?? null,
      cadences: ss.slice(-600).map((s) => s.cadence),
      mount: run.analyzer.mount.issue,
      hz: h.hz,
      gyro: run.log.device.gyro,
      wake: h.wake,
      noData: t - this.t0 > 3 && !run.analyzer.connected(t),
      speed: run.speedNow(t),
      refSpeed: run.analyzer.refSpeed,
      gate: run.analyzer.gate,
      gpsError: h.gpsError,
      drill: drill
        ? (() => {
            const a = drill.at(t)
            const runs = drill.phases.filter((p) => p.kind === 'run')
            const n = runs.filter((p) => p.start <= a.phase.start).length
            return { phase: a.phase, remaining: a.remaining, next: a.next, n, of: runs.length, lab: drill.options.version === 'lab' }
          })()
        : null,
    }
  }
}
