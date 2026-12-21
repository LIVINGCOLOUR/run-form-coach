// トレッドミルの検証の採点（scripts/treadmill-grade.mjs）で使う：記録を、いまの判定のコードにもう一度通す。
// アプリ本体（src/）は読むだけで変えない。線の上書き（--set）は、params.ts の入れ物をこの中で書き換えて行う
// （判定は入れ物を毎回読むので、書き換えたあとに作ったコーチに効く）。grade から rolldown で1つにまとめて読む
//
// カメラ版：記録の1コマごとの値（見えているか・走る動きか・首／上体／体全体の角度・腰の高さ・向き）を、
//   撮ったときと同じ順で Coach に渡す。骨格を取らなかったコマ（記録にない）は、撮ったときと同じく時間だけ進める。
//   限り：ふだんの記録では、撮ったときに骨格を取らなかったコマ（安定して走っている間は10秒のうち3秒だけ取る）は記録にないので、
//   線を変えて「もっと細かく見たはず」になっても、その分の値は足せない。
//   全コマ記録（?full=1 で撮った、log.full のある記録）は走っている間の毎コマがあるので、この限りはない。
//   thin を付けると、全コマの記録をふだんの間引き（Live.tsx と同じく、コーチが要ると言ったコマだけ見る）に通し直せる。
//   記録の moving 列は1コマずつの判定なので、走り始め・止まりは撮ったときと同じく Coach の中で直近のコマの割合から決め直す。
//   running: 'steps' を付けると、1コマずつの判定を歩数（ピッチ RUNNING.runSpm 以上）だけにする（記録の by 列が steps のコマだけ走っている）。
//   その場で走るフリの見分け（RUNNING.inPlaceForTesting）を入れて撮った記録を、いまの判定（切っている）で通すため。
//   骨格の点（記録の19点）があるコマは、撮ったときと同じくコマとしてコーチに渡す（着地の位置は点から測る。src/modes/camera/landing.ts）
// スマホ版：記録の生の加速度・角速度（届いたコマすべて）を、PhoneRun にそのまま渡す（撮ったときとほぼ同じになる）
import { Coach } from '../../src/modes/camera/coach'
import { LIMITS, REL_LIMITS, FORM, LANDING, GOOD, HIP_ABS, BASE_SETTLE, BASELINE } from '../../src/modes/camera/params'
export { applyStrictness, STAND_REF } from '../../src/modes/camera/params'
// 答えつきの記録（/lab/）・崩しの撮影の、スマホの記録の区間の印から区間を作る・区間ごとの値の表
export { LAB_SETTLE, labReport, sectionsFromMarks, freeReplay, freeReport } from '../../src/modes/phone/labValues'
export { atReport } from '../../src/modes/phone/atSegments'
import { ABSENCE, CUE as CUE_P, HIP_REF, POWER, PRAISE, QUIET, RUNNING, SCORE } from '../../src/core/params'
import { CUE, RECOVER, SAY, PHRASES, FORM_SAY, phraseId } from '../../src/core/phrases'
import { activeItems } from '../../src/core/level'
import { ITEM_KEYS, type Frame, type ItemKey, type RunLog, type Session } from '../../src/core/types'
import type { HipAbs, Measure, StandA, StandRel } from '../../src/modes/camera/types'
import { hipEarLean, midstance, stanceKnee } from '../../src/modes/camera/geometry'
import { median } from '../../src/modes/camera/landing'
import { PHONE_MEASURED, PHONE_VOICED, PhoneRun } from '../../src/modes/phone/session'
import { PHONE_CUE } from '../../src/modes/phone/analyzer'
import { MOUNT, PHONE_LIMITS, sinkLevelOf } from '../../src/modes/phone/params'
import { currentPhoneLog } from '../../src/modes/phone/axes'
import { phoneWearNote, type PhoneLog } from '../../src/modes/phone/log'
import type { DrillOptions } from '../../src/modes/phone/drill'

// --set で書き換えられる入れ物
export const PARAMS: Record<string, Record<string, unknown>> = {
  LIMITS, REL_LIMITS, FORM, LANDING, GOOD, HIP_ABS, BASE_SETTLE, CUE: CUE_P, QUIET, PRAISE, POWER, RUNNING, ABSENCE, SCORE, HIP_REF, PHONE_LIMITS, MOUNT,
}
// 短い名前 → 入れ物の場所
export const ALIASES: Record<string, string> = {
  head: 'LIMITS.head.cue', // 頭が前に出た量（度）。今日の基準との差
  hip: 'LIMITS.hip.cue', // 腰の下がり（%）
  trunkRel: 'REL_LIMITS.trunk.cue', // 上体：今日の基準からの増え（度）
  bodyRel: 'REL_LIMITS.body.cue', // 体全体：今日の基準からの増え（度）
  trunkBackRel: 'REL_LIMITS.trunkBack.cue', // 上体の起きすぎ：今日の基準から後ろへ（度）
  bodyBackRel: 'REL_LIMITS.bodyBack.cue', // 体全体の起きすぎ：今日の基準から後ろへ（度）
  bodyMin: 'FORM.body.min', // 正しいフォームの線：体全体の起きすぎ（度より小さい）
  bodyMax: 'FORM.body.max', // 正しいフォームの線：体全体の倒れすぎ（度より大きい）
  trunkMin: 'FORM.trunk.min', // 正しいフォームの線：上体が後ろ（度より小さい）
  trunkMax: 'FORM.trunk.max', // 正しいフォームの線：前かがみ（度より大きい）
  headNeck: 'FORM.head.neck', // 正しいフォームの線：頭が前（首の角度、度）
  headLean: 'FORM.head.headLean', // 正しいフォームの線：頭が前（頭の位置、度）
  landing: 'LIMITS.landing.cue', // 着地：今日の基準からのかかとの前の増え（脚の長さに対する割合）
  landingMax: 'FORM.landing.max', // 着地の決まった線（速さで補正したかかとの前）
  landingSay: 'FORM.landing.say', // 着地の決まった線を声にするか（1 で声にする、0 で声にしない）
  speedGuard: 'LANDING.speedGuard', // 着地：速さの目安がこの割合を越えて変わったら、比べずに基準を作り直す
  window: 'CUE.window', // 声をかける窓（秒）
  cadence: 'PHONE_LIMITS.cadence.cue', // スマホ：ピッチの下がり（%）
  bounce: 'PHONE_LIMITS.bounce.cue', // スマホ：上下動の増え（%）。いまは声にしない（--items all で声にしたとして通す）
  contact: 'PHONE_LIMITS.contact.cue', // スマホ：接地の割合の増え（%）。「腰が沈んでいる」と言う試し（2026-12-10 から声にする）
  braking: 'PHONE_LIMITS.braking.cue', // スマホ：ブレーキ（声にしない）
}

// 「名前=値」を入れ物に書き込む。戻り値は書き込んだ場所と、前の値。はい・いいえの値（FORM.landing.say）は 0 か 1 で渡す
export function setParam(spec: string): { path: string; before: unknown; after: number | boolean } {
  const i = spec.indexOf('=')
  if (i < 0) throw new Error(`--set は 名前=値 の形で渡してください（${spec}）`)
  const name = spec.slice(0, i).trim()
  const value = Number(spec.slice(i + 1))
  if (!Number.isFinite(value)) throw new Error(`--set の値が数ではありません（${spec}）`)
  const path = ALIASES[name] ?? name
  const keys = path.split('.')
  let obj: Record<string, unknown> | undefined = PARAMS[keys[0]]
  for (const k of keys.slice(1, -1)) obj = obj?.[k] as Record<string, unknown> | undefined
  const last = keys[keys.length - 1]
  if (!obj || keys.length < 2 || (typeof obj[last] !== 'number' && typeof obj[last] !== 'boolean')) {
    throw new Error(`--set の名前が分かりません（${name}）。短い名前: ${Object.keys(ALIASES).join(', ')}。または ${Object.keys(PARAMS).join('・')} の中の場所（例 LIMITS.head.cue）`)
  }
  const before = obj[last]
  const after = typeof before === 'boolean' ? value !== 0 : value
  obj[last] = after
  return { path, before, after }
}

// 話した言葉 → 項目。声かけでない言葉は null
export type Said = { item: string; kind: 'cue' | 'recover' | 'praise' | 'tone' | 'mount' } | null
const BY_TEXT = new Map<string, NonNullable<Said>>()
for (const [k, text] of Object.entries(CUE)) BY_TEXT.set(text, { item: k, kind: 'cue' })
for (const [k, text] of Object.entries(PHONE_CUE)) BY_TEXT.set(text, { item: k, kind: k === 'mount' || k === 'loose' || k === 'place' ? 'mount' : 'cue' })
for (const text of [...RECOVER, FORM_SAY.ok]) BY_TEXT.set(text, { item: 'recover', kind: 'recover' })
for (const text of [SAY.praise5, SAY.quietStart, SAY.quietDone, PHRASES.phonePraise5, PHRASES.phoneQuietDone, FORM_SAY.set, FORM_SAY.good]) BY_TEXT.set(text, { item: 'praise', kind: 'praise' })
// アプリの言葉か（走り出しの声を並べるとき、段の切り替えなどの記録を除くため）
export const isPhrase = (text: string) => phraseId(text) !== undefined

export function classify(text: string): Said {
  const tone = /^tone:on:([^:]+)/.exec(text)
  if (tone) return { item: tone[1], kind: 'tone' }
  return BY_TEXT.get(text) ?? null
}

export interface Ev {
  T: number // ふつうの時刻（ms、その端末の時計）
  text: string
  lead?: boolean // カメラ版：正しいフォームの線で言った声（整える・直った・整った。CueRecord.lead）
}

const unwrap = <T>(f: unknown): { log: T; session?: unknown } => {
  const o = f as { log?: T }
  return o && typeof o === 'object' && 'log' in o ? (o as { log: T; session?: unknown }) : { log: f as T }
}

export function isPhone(file: unknown): boolean {
  return (unwrap<{ mode?: string }>(file).log as { mode?: string }).mode === 'phone'
}

// スマホの記録のスマホの位置（腰の後ろのときだけ言葉を返す。前は空。src/modes/phone/log.ts の wear）
export const wearNote = (file: unknown): string => phoneWearNote(unwrap<PhoneLog>(file).log)

// 記録にある言葉（撮ったときのもの）を、ふつうの時刻に直して返す
export function loggedEvents(file: unknown): { events: Ev[]; clock: boolean } {
  const { log } = unwrap<RunLog | PhoneLog>(file)
  const c = log.clock
  const toT = (t: number) => (c ? c.epochMs + t * 1000 - c.perfMs : log.startedAt + t * 1000)
  return { events: log.events.map(([t, text]) => ({ T: toT(t), text })), clock: !!c }
}

// 記録にあるか（1コマごとの値）を調べる
export function inventory(file: unknown): { kind: 'camera' | 'phone'; frames: number; measures: number; points: number; clock: boolean; columns: string[]; spanSec: number; full: boolean } {
  const { log } = unwrap<RunLog | PhoneLog>(file)
  if (isPhone(file)) {
    const l = log as PhoneLog
    const rows = l.rows ?? []
    return { kind: 'phone', frames: rows.length, measures: (l.seconds ?? []).length, points: 0, clock: !!l.clock, columns: [...l.columns], spanSec: rows.length ? (Number(rows[rows.length - 1][0]) - Number(rows[0][0])) : 0, full: true }
  }
  const l = log as RunLog
  const ci = (n: string) => l.columns.indexOf(n)
  const ineck = ci('neck')
  const off = l.columns.length - 1
  const rows = l.rows ?? []
  return {
    kind: 'camera',
    frames: rows.length,
    measures: ineck < 0 ? 0 : rows.filter((r) => r[ineck] !== -999).length,
    points: rows.filter((r) => r.length >= off + (l.points?.length ?? 0) * 3 && (l.points?.length ?? 0) > 0).length,
    clock: !!l.clock,
    columns: l.columns,
    spanSec: rows.length ? rows[rows.length - 1][0] - rows[0][0] : 0,
    full: !!l.full,
  }
}

// ---- カメラ版：記録を Coach にもう一度通す ----
export interface ReplayOut {
  events: Ev[] // しくみが話した言葉（ふつうの時刻）
  items: string[] // 声をかける項目
  warnings: string[]
  runStartT: number | null // 走り始めた（しくみが running になった）時刻
  // 走り始めの自分の基準（HIP_REF の区間）を作った時刻（ふつうの時刻）と、その値。カメラ版だけ。基準ができなければ null
  // hipRatio：腰の基準（立脚中期の 腰の高さ ÷ 立脚側の脚の長さ。coach.ts の hipOf）
  ref?: { from: number; to: number; neck: number; trunk: number; body: number; headLean: number; hipRatio: number | null } | null
  // カメラ版の1秒ごとの記録（ふつうの時刻）：前側・後ろ側の値（yawSign）と、着地の窓の値（Sample.land。窓の山が足りない秒は無い）。
  // あわせて、着地の今日の基準と、速さが変わって作り直した回数
  // hipAbs：腰の決まった線の値（記録だけ。params.ts の HIP_ABS）。hipMid：その秒の立脚中期の腰の高さ。paused：姿勢を基準と比べなかった秒
  // stand：立った姿勢 a を基準にした値と、猫背の決まった線の候補（記録だけ。params.ts の STAND_REF）
  // pace：ピッチ・上下動の、今日の基準からの変化（Sample.pace。camera/gaitDrift.ts）
  secs?: { T: number; yaw?: number; land?: NonNullable<Session['samples'][number]['land']>; hipAbs?: HipAbs; hipMid?: number; paused?: boolean; stand?: StandRel; pace?: Session['samples'][number]['pace'] }[]
  // 立った姿勢 a（記録のイベント pose:a。無ければ null）。hipFrom：腰の高さを、イベントから取ったか（event）、a を測った3秒の記録の行から出したか（rows。腰を記録する前の記録）
  standA?: (StandA & { hipFrom?: 'event' | 'rows' }) | null
  // 落ち着いてからの基準（params.ts の BASE_SETTLE）を作った時刻（ふつうの時刻）。作らずにあきらめたら -1、走りが短くて作らなかったら null
  settledT?: number | null
  landRef?: { heel: number; speed: number; near: string; n: number } | null
  landRebuilds?: number
  form?: Session['form'] // 正しいフォームとの比べ（結果の画面の値）
}

// fromMs：この時刻（その端末の時計、ms）より前のコマは通さない（歩いている間にしくみが走り始めていても、基準をジョグで作り直すため）
// thin：全コマ記録を、ふだんの間引きに通し直す（コーチが要らないと言ったコマは、撮ったときの onSkip と同じく時間だけ進める）
// setup：'logged' なら、撮ったときと同じに、胸を開いた立ち方（イベント pose:b の首・頭の位置）をコーチに渡す。
//   ランナーのレベルとベルトの速さの線は、採点の道具が先に applyStrictness(レベル, loggedSetup の kmh) で入れておく
//   （コーチに level や kmh を渡すと、線を入れ直すので --set の上書きが消えるため）。無ければ今までどおり b を渡さない
export function replayCamera(file: unknown, opts: { items?: 'all' | 'logged'; fromMs?: number; thin?: boolean; running?: 'logged' | 'steps'; setup?: 'logged' } = {}): ReplayOut {
  const { log, session } = unwrap<RunLog>(file)
  const s = session as Session | undefined
  const warnings: string[] = []
  const col = (n: string) => {
    const i = log.columns.indexOf(n)
    if (i < 0) throw new Error(`カメラ版の記録に列 ${n} がありません`)
    return i
  }
  const [it, ip, iv, imov, ineck, itrunk, ibody, ihip, iyaw, ilean] = ['t', 'phase', 'visible', 'moving', 'neck', 'trunk', 'body', 'hipRatio', 'yaw', 'headLean'].map(col)
  // 顎の列は、あとから足した（ない記録では 0。声はかけないので判定は変わらない）
  const ichin = log.columns.indexOf('chin')
  // by 列：0 = 走っていない、1 = 歩数で走っている、2 = その場で走るフリ（src/modes/camera/log.ts の BY）
  const iby = opts.running === 'steps' ? col('by') : -1
  const BY_STEPS = 1
  const runPhase = log.phases.indexOf('run')
  const c = log.clock
  if (!c) warnings.push('記録に時計の対応（clock）がありません（動画で試した記録）。時刻は startedAt から数えます')
  const toT = (t: number) => (c ? c.epochMs + t * 1000 - c.perfMs : log.startedAt + t * 1000)
  // 撮ったときの「声をかける項目」（ランナーのレベル）。記録になければすべて
  let items: ItemKey[] | undefined
  if (opts.items !== 'all' && s?.focus) items = activeItems(s.focus.step)
  else if (opts.items !== 'all') warnings.push('結果（session）に「注意した項目」（focus）がないので、すべての項目で声をかけるとして通しました')
  const open = opts.setup === 'logged' ? loggedSetup(log, s).open : undefined
  // 立った姿勢 a は、いつも撮ったときと同じに渡す（そこからの差を記録するだけで、声・判定は変わらない）
  const standA = loggedStand(log)
  const coach = new Coach({ pause: RUNNING.pauseEnabled, items, ...(open ? { open } : {}), stand: standA })
  const events: Ev[] = []
  // 骨格の点（記録の19点）からコマを作る（撮ったときにコーチに渡していたもの。なめらかにして傾きを直したあとの点）
  const off = log.columns.length - 1
  const npts = log.points?.length ?? 0
  const frameOf = (r: number[]): Frame | undefined => {
    if (!npts || r.length < off + npts * 3) return undefined
    const f: Frame = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }))
    log.points.forEach((pi, k) => (f[pi] = { x: r[off + k * 3], y: r[off + k * 3 + 1], v: r[off + k * 3 + 2] }))
    return f
  }
  let runStartT: number | null = null
  // 走り始めの基準にためた最初の秒・最後の秒の時刻（基準ができる前に止まって作り直したら、数え直す）
  let refFrom: number | null = null
  let refTo: number | null = null
  let refCount = 0
  const rows = log.rows.filter((r) => r[ip] === runPhase && (opts.fromMs === undefined || toT(r[it]) >= opts.fromMs)).sort((a, b) => a[it] - b[it])
  if (!rows.length) warnings.push('走る段（phase=run）のコマがありません')
  let lastT: number | null = null
  let lastPresent = true
  let lastMoving = false
  let ended = false
  // 話した言葉が、しくみの声の記録（coach.cues）のどれか。正しいフォームの線で言った声（lead）を見分けるため
  let ci = 0
  // 1秒ごとの記録ができた時刻（ふつうの時刻）と、前側・後ろ側の値・着地の値
  const secs: NonNullable<ReplayOut['secs']> = []
  let seen = 0
  // 落ち着いてからの基準を作った時刻（ふつうの時刻）
  let settledT: number | null = null
  const cam = (coach as unknown as { analyzer: { settledAt: number | null } }).analyzer
  const handle = (ev: ReturnType<Coach['update']>, t: number) => {
    if (settledT === null && cam.settledAt !== null) settledT = cam.settledAt < 0 ? -1 : toT(t)
    for (; seen < coach.samples.length; seen++) {
      const x = coach.samples[seen]
      const ha = (x as typeof x & { hipAbs?: HipAbs }).hipAbs
      const st = (x as typeof x & { stand?: StandRel }).stand
      secs.push({ T: toT(t), yaw: x.yaw, ...(x.land ? { land: x.land } : {}), ...(ha ? { hipAbs: ha } : {}), ...(x.hipMid ? { hipMid: x.hipMid.hip } : {}), ...(x.paused ? { paused: true } : {}), ...(st ? { stand: st } : {}), ...(x.pace ? { pace: x.pace } : {}) })
    }
    const n = coach.refSeconds
    if (n < refCount || n === 0) refFrom = null
    if (n > refCount) {
      refFrom ??= toT(t)
      refTo = toT(t)
    }
    refCount = n
    for (const e of ev) {
      if (e.type === 'speak') {
        const c = coach.cues[ci]
        const lead = c && c.text === e.text ? (ci++, c.lead) : undefined
        events.push({ T: toT(t), text: e.text, ...(lead ? { lead } : {}) })
      }
      // 音の知らせ（ピッチのメトロノーム）。classify が tone として読む
      if (e.type === 'tone' && e.on) events.push({ T: toT(t), text: `tone:on:${e.item}` })
      if (e.type === 'state' && e.state === 'running' && runStartT === null) runStartT = toT(t)
      if (e.type === 'state' && e.state === 'ended') ended = true
    }
  }
  if (opts.thin && !log.full) warnings.push('間引いて撮った記録なので、--thin は効きません（もともと間引かれています）')
  const thin = !!opts.thin && !!log.full
  // 骨格を取らなかったコマの代わり：時間だけ進める（撮ったときは毎コマ onSkip が呼ばれていた）。
  // 全コマ記録では骨格を取らなかったコマがない（行のすき間は、骨格の推定が間に合わなかったコマで、撮ったときも何も呼ばれていない）
  const SKIP = 1 / 15
  for (const r of rows) {
    if (ended) break
    const t = r[it]
    if (lastT !== null && !log.full) for (let u = lastT + SKIP; u < t - SKIP / 2; u += SKIP) handle(coach.update({ t: u, present: lastPresent, moving: lastMoving }), u)
    if (ended) break
    // ふだんの間引き（Live.tsx の want）：見えていて、コーチが要らないと言ったコマは骨格を取らない
    if (thin && lastPresent && !coach.wantsDetail()) {
      handle(coach.update({ t, present: lastPresent, moving: lastMoving }), t)
      lastT = t
      continue
    }
    const visible = r[iv] === 1
    const moving = opts.running === 'steps' ? r[iby] === BY_STEPS : r[imov] === 1
    const m: Measure | undefined = visible && r[ineck] !== -999 ? { neck: r[ineck], trunk: r[itrunk], body: r[ibody], hipRatio: r[ihip], yaw: r[iyaw], headLean: r[ilean], chin: ichin < 0 ? 0 : r[ichin], dir: 1 } : undefined
    // 腰（立脚中期のコマの腰の高さと膝の曲がり）は記録の列にないので、骨格の点から測り直す（撮ったときと同じ geometry の midstance）
    const frame = m ? frameOf(r) : undefined
    if (m && frame) {
      const mid = midstance(frame)
      if (mid) m.mid = mid
      const k = stanceKnee(frame)
      if (k !== null) m.kst = k
      m.hipEar = hipEarLean(frame)
    }
    handle(coach.update({ t, present: visible, moving, m, frame }), t)
    lastT = t
    lastPresent = visible
    lastMoving = moving
  }
  const lr = coach.leanRef
  const analyzer = (coach as unknown as { analyzer: { hipRef: { hip: number; knee: number } | null; settledAt: number | null; drift: { ref: ReplayOut['landRef']; rebuilds: number } } }).analyzer
  const hipRef = analyzer.hipRef?.hip ?? null
  const ref = lr && refFrom !== null && refTo !== null ? { from: refFrom, to: refTo, neck: lr.neck, trunk: lr.trunk, body: lr.body, headLean: lr.headLean, hipRatio: hipRef } : null
  return { events, items: items ?? ITEM_KEYS, warnings, runStartT, ref, secs, settledT, standA, landRef: analyzer.drift.ref, landRebuilds: analyzer.drift.rebuilds, form: coach.finish().form }
}

// 撮ったときのベルトの速さと、胸を開いた立ち方（b）の首・頭の位置（Live.tsx が Coach に渡したもの）
export function loggedSetup(log: RunLog, s: Session | undefined): { kmh?: number; open?: { neck: number; headLean: number } } {
  const out: { kmh?: number; open?: { neck: number; headLean: number } } = {}
  if (s?.speedKmh !== undefined && s.speedSource === 'belt') out.kmh = s.speedKmh
  const b = [...(log.events ?? [])].reverse().find((e) => typeof e[1] === 'string' && e[1].startsWith('pose:b '))
  const m = b && /neck (-?[\d.]+) headLean (-?[\d.]+)/.exec(b[1])
  if (m) out.open = { neck: Number(m[1]), headLean: Number(m[2]) }
  return out
}

// 撮ったときの立った姿勢 a（イベント pose:a の頭の位置・首・腰の高さ。Live.tsx が Coach に渡したもの）。無ければ null。
// 腰の高さを記録する前の記録（イベントに hip が無い）は、a を測った BASELINE.collect 秒（イベントの直前）の、見えていた行の hipRatio の真ん中で代える
export function loggedStand(log: RunLog): (StandA & { hipFrom?: 'event' | 'rows' }) | null {
  const a = [...(log.events ?? [])].reverse().find((e) => typeof e[1] === 'string' && e[1].startsWith('pose:a '))
  if (!a) return null
  const num = (k: string) => {
    const m = new RegExp(`(?:^| )${k} (-?[\\d.]+)`).exec(a[1])
    return m ? Number(m[1]) : undefined
  }
  const headLean = num('headLean')
  const neck = num('neck')
  if (headLean === undefined || neck === undefined) return null
  const hip = num('hip')
  if (hip !== undefined) return { headLean, neck, hip, hipFrom: 'event' }
  const [it, iv, ihip] = ['t', 'visible', 'hipRatio'].map((n) => log.columns.indexOf(n))
  const hs = it < 0 || iv < 0 || ihip < 0 ? [] : log.rows.filter((r) => r[it] <= a[0] && r[it] >= a[0] - BASELINE.collect && r[iv] === 1 && r[ihip] > 0).map((r) => r[ihip])
  return hs.length ? { headLean, neck, hip: median(hs), hipFrom: 'rows' } : { headLean, neck }
}

// 区間（ふつうの時刻 from〜to）の、立った姿勢 a を基準にした値の真ん中（params.ts の STAND_REF。記録だけ）。
// hunch は猫背の決まった線の候補を越えた秒の割合、n は値のあった秒の数。値が無ければ undefined
export function standStats(secs: NonNullable<ReplayOut['secs']>, from: number, to: number) {
  const xs = secs.filter((x) => x.T >= from && x.T < to && x.stand).map((x) => x.stand!)
  const med = (k: keyof StandRel) => {
    const v = xs.map((x) => x[k]).filter((y): y is number => typeof y === 'number')
    return v.length ? median(v) : undefined
  }
  const h = xs.filter((x) => x.hunchAbs !== undefined)
  return {
    n: xs.length,
    headVsA: med('headVsA'), neckVsA: med('neckVsA'), hipVsA: med('hipVsA'), hipVsAAll: med('hipVsAAll'), hipEar: med('hipEar'), trunk: med('trunk'), headLean: med('headLean'),
    hunch: h.length ? h.filter((x) => x.hunchAbs === 1).length / h.length : undefined,
  }
}

// ---- スマホ版：生の値を PhoneRun にもう一度通す ----
// items: 'all' なら、測って記録するだけの項目（接地・上下動、session.ts の PHONE_MEASURED）も声にしたとして通す（声が出たはずかを見るため）
export function replayPhone(file: unknown, opts: { fromMs?: number; items?: 'all' | 'app' } = {}): ReplayOut {
  // 生の値は、いまの決まり（src/modes/phone/axes.ts）にそろえて通す。印のない前の記録は、角速度の並び（と iOS のウェブの加速度の符号）を直す
  const log = currentPhoneLog(unwrap<PhoneLog>(file).log)
  const warnings: string[] = []
  if (log.motionFrom && log.motionFrom !== 'native') warnings.push(`前の読みの記録（${log.motionFrom}）なので、角速度の並び${log.motionFrom === 'ios-web' ? 'と加速度の符号' : ''}を直して通した。ブレーキ・付け方の確認・左右の値は、そのときの記録と違う`)
  const kindEv = log.events.find(([, text]) => text.startsWith('kind:'))?.[1]
  let kind: ConstructorParameters<typeof PhoneRun>[3]
  if (kindEv?.startsWith('kind:drill:')) {
    const [, , version, extra] = kindEv.split(':')
    // 答えつきの記録（lab）は声を出さない走り。--items all のときは、ふつうの走りとして（ピッチ・接地・上下動を声にするとして）通し、
    // 声が出たはずかを見る（崩しの撮影として通すと、区間の始め10秒と誘導の声の近くの声を待たせるので、30秒の区間ではほとんど出ない）
    if (version === 'lab' && opts.items === 'all') warnings.push('答えつきの記録は声を出さない走りなので、--items all では、ふつうの走りとして通し直した（区間の印はそのとき残したものを使う）')
    else kind = { kind: 'drill', drill: { version: version as DrillOptions['version'], extra: extra === 'extra', upper: extra === 'upper' } }
  } else if (kindEv) warnings.push(`練習・テストの記録（${kindEv}）は、ふつうの走りとして通しました`)
  if (log.where === 'outdoor') warnings.push('外の記録です。GPS の速さは通し直していません（トレッドミルとして通しました）')
  const voiced = opts.items === 'all' ? [...PHONE_VOICED, ...PHONE_MEASURED] : PHONE_VOICED
  const run = new PhoneRun(log.clock, { userAgent: log.device.userAgent, intervalMs: log.device.intervalMs }, 'treadmill', kind, voiced, sinkLevelOf(log.sink))
  const ci = (n: string) => log.columns.indexOf(n)
  const [it, iax, iay, iaz, igx, igy, igz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map(ci)
  const num = (v: number | null | undefined) => (v === null || v === undefined ? undefined : v)
  let last: number | null = null
  const c0 = log.clock
  const from = opts.fromMs === undefined ? -Infinity : (opts.fromMs - c0.epochMs + c0.perfMs) / 1000
  for (const r of log.rows) {
    const t = r[it] as number
    if (t < from) continue
    // 値が途切れた間は、タイマーの代わりに時間を進める（撮ったときは画面のタイマーが呼んでいた）
    if (last !== null && t - last > 0.5) for (let u = last + 0.25; u < t; u += 0.25) {
      run.tick(u)
      run.guide(u)
    }
    run.feed({ t, ax: r[iax] as number, ay: r[iay] as number, az: r[iaz] as number, gx: num(r[igx]), gy: num(r[igy]), gz: num(r[igz]) })
    if (run.drill && (last === null || Math.floor(t * 4) !== Math.floor(last * 4))) run.guide(t)
    last = t
    if (run.coach.state === 'ended') break
  }
  if (log.truncated) warnings.push('生の値が途中で止まっている記録です（MAX_RAW）')
  const c = log.clock
  const events = run.rec.log.events.map(([t, text]) => ({ T: c.epochMs + t * 1000 - c.perfMs, text }))
  return { events, items: [...voiced], warnings, runStartT: null }
}

// 時計を合わせる手がかり：ジャンプの「はい」の前後で、大きく動き始めた時刻（ふつうの時刻 ms）。strength は動きの大きさ ÷ ふだんのばらつき（999 まで）
export function findJump(file: unknown, nearMs: number, beforeMs = 2000, afterMs = 8000): { T: number; strength: number } | null {
  const { log } = unwrap<RunLog | PhoneLog>(file)
  const c = log.clock
  if (!c) return null
  const toT = (t: number) => c.epochMs + t * 1000 - c.perfMs
  const pts: { T: number; v: number }[] = []
  if (isPhone(file)) {
    const l = log as PhoneLog
    const [it, iax, iay, iaz] = ['t', 'ax', 'ay', 'az'].map((n) => l.columns.indexOf(n))
    for (const r of l.rows) {
      const T = toT(r[it] as number)
      if (T < nearMs - beforeMs || T > nearMs + afterMs) continue
      pts.push({ T, v: Math.hypot(r[iax] as number, r[iay] as number, r[iaz] as number) })
    }
  } else {
    // 腰の高さ（y は下向きなので、跳ぶと小さくなる）。腰の点が見えているコマだけ
    const l = log as RunLog
    const off = l.columns.length - 1
    const it = l.columns.indexOf('t')
    const LH = l.points.indexOf(23)
    const RH = l.points.indexOf(24)
    if (LH < 0 || RH < 0) return null
    for (const r of l.rows) {
      const T = toT(r[it])
      if (T < nearMs - beforeMs || T > nearMs + afterMs || r.length < off + l.points.length * 3) continue
      if (r[off + LH * 3 + 2] < 0.5 || r[off + RH * 3 + 2] < 0.5) continue
      pts.push({ T, v: -(r[off + LH * 3 + 1] + r[off + RH * 3 + 1]) / 2 })
    }
  }
  if (pts.length < 10) return null
  const vs = pts.map((p) => p.v).sort((a, b) => a - b)
  const med = vs[vs.length >> 1]
  const mad = vs.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[vs.length >> 1] || 1e-6
  // いちばん大きく動いたコマの半分を越えた、最初のコマ（模擬や、跳び直したときに、あとのジャンプを拾わないように）
  const dev = (q: { v: number }) => Math.abs(q.v - med)
  const peak = Math.max(...pts.map(dev))
  const best = pts.find((q) => dev(q) >= peak / 2)!
  return { T: best.T, strength: Math.min(999, peak / mad) }
}
