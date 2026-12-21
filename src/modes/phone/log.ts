import type { CoachState } from '../../core/engine'
import type { PhoneSample } from './analyzer'
import type { Estimate, PhoneMeasure } from './signal'
import { mountVerdict, type MountFeatures } from './mount'
import type { FatigueResult } from './fatigue'
import type { SinkEst } from './sink'
import type { CueLines } from './params'
import type { SideEst } from './side'
import { SPEED_GATES, type FixOut, type GpsFix } from './speed'
import { MOTION_AXES, type MotionMark } from './axes'

// スマホ版の調整用の記録。センサーの生の値（届いたコマすべて）と、1秒ごとの判定の値を残す
// 書き出したファイルを、トレッドミルで同時に撮ったカメラ版の記録と時刻で合わせて比べる（作る順番の2）
//
// 時刻は2つ持つ：
//   t：performance.now() の秒（この記録の中の並びと間隔に使う。カメラ版の記録の t と同じ時計）
//   wallMs：ふつうの時刻（1970年からのミリ秒）。clock の2つの値から t を直したもので、別の端末の記録と合わせるのに使う
//     wallMs = clock.epochMs + (t × 1000 − clock.perfMs)

export const PHONE_RAW_COLUMNS = ['t', 'wallMs', 'ax', 'ay', 'az', 'gx', 'gy', 'gz', 'state'] as const
export const PHONE_SECOND_COLUMNS = [
  't', 'wallMs', 'sec', 'cadence', 'bounceCm', 'brakingMs', 'regularity', 'accRms', 'score', 'quiet', 'mount',
  'vCadence', 'vBounce', 'vBraking', 'stepHz', 'gravity', 'gyroSwing', 'gyroHf', 'upX', 'upY', 'upZ', 'speed', 'gate',
  'brakingFixed', 'gyroLevel', 'apRegularity', 'ratioV', 'ratioAP', 'ratioML', 'contactMs', 'vContact', 'contactMs5', 'loose',
  'sinkCm', 'sinkCt',
  'sideOk', 'stepL', 'stepR', 'effL', 'effR', 'peakL', 'peakR',
] as const
// 位置が届くたびの1行（外だけ）。位置そのもの（緯度・経度）は残さない（家の場所が分かるため）。速さは前の点からの距離で出し直せる
export const PHONE_GPS_COLUMNS = ['t', 'wallMs', 'accuracy', 'speedDevice', 'stepM', 'raw', 'speed', 'used', 'altitude', 'altitudeAccuracy'] as const
// 気圧計が値を出すたびの1行（iPhone アプリだけ。CMAltimeter）。坂で接地・上下動の値が変わるかを、あとで確かめるための記録だけ（2026-12-18 から）
export const PHONE_BARO_COLUMNS = ['t', 'wallMs', 'relAltM', 'kPa'] as const
// state の列の数字（しくみの状態）。mount の列の数字（付け方の問題）
// 走っている間に少しずつ端末へ書き出す配列（core/logChunks.ts のかたまり。生の値・1秒ごとの値・GPS・気圧計）
export const PHONE_LOG_PATHS = ['rows', 'seconds', 'gps', 'baro']
export const PHONE_STATES: readonly CoachState[] = ['waiting', 'running', 'paused', 'ended']
export const PHONE_MOUNTS = [null, 'notWaist', 'loose', 'shifted'] as const

// スマホの位置（ホームと /lab/ の「スマホの位置」。storage.ts の loadPhoneWear）。front＝腰の前・おへその下（既定）、back＝腰の後ろの真ん中。
// いまは記録に残すだけで、測り方・線は前も後ろも同じ
export type PhoneWear = 'front' | 'back'
// 記録のスマホの位置。印のない記録（2026-12-18 より前）は前
export const phoneWearOf = (log: { wear?: PhoneWear }): PhoneWear => (log.wear === 'back' ? 'back' : 'front')
// Mac の採点の表の頭に書く、スマホの位置の言葉。前（既定）は書かない
export const phoneWearNote = (log: { wear?: PhoneWear }): string => (phoneWearOf(log) === 'back' ? 'スマホの位置：後ろ（腰の真ん中）' : '')

export interface PhoneLog {
  id: string
  mode: 'phone'
  startedAt: number // ふつうの時刻（ms）
  clock: { perfMs: number; epochMs: number } // 同じ瞬間の performance.now() と Date.now()
  device: { userAgent: string; intervalMs: number | null; gyro: boolean; sim?: number } // sim：模擬データで試したときの速さ（倍）
  where?: 'outdoor' | 'treadmill' // 外（GPS の速さで判定を止める）か、トレッドミル（速さは一定とみなす）か
  wear?: PhoneWear // スマホの位置（腰の前か後ろか）。ないのは 2026-12-18 より前の記録で、前
  cueLines?: CueLines // その走りで使った、ピッチと腰の沈みの声の線（%。ホームの設定。params.ts の cueLines）。ないのは 2026-12-21 より前の記録で、ふつう
  // 生の値（ax〜gz）の軸の並びと符号の決まり（axes.ts）。axes 2：端末の x・y・z 軸、加速度は W3C の向き（止まっていると上向き +9.8）。
  // accSign：ブラウザの加速度にかけた数（iOS のウェブは −1）。2026-12-07 より前の記録にはない（ウェブの道は gx〜gz の並びが違い、iOS は加速度の符号が逆。
  // Mac では axes.ts の currentPhoneLog でそろえて読む）
  motion?: MotionMark
  units: Record<string, string>
  columns: readonly string[]
  rows: (number | null)[][] // 生の値（PHONE_RAW_COLUMNS）
  secondColumns: readonly string[]
  seconds: (number | null)[][] // 1秒ごとの判定の値（PHONE_SECOND_COLUMNS）。測れなかった値は null
  events: [number, string][] // [t, 話した言葉やしくみの状態の切り替え]
  gpsColumns?: readonly string[]
  gps?: (number | null)[][] // 位置が届くたびの値（PHONE_GPS_COLUMNS）。外だけ
  baroColumns?: readonly string[]
  baro?: (number | null)[][] // 気圧計の値（PHONE_BARO_COLUMNS）。iPhone アプリで、気圧計が値を出したときだけ（ウェブにはない）
  truncated?: boolean // 前の記録だけ：生の値が多すぎて途中で止めた（いまは上限を置かず、少しずつ端末へ書き出す）
  // 走っている間に少しずつ端末へ書き出した記録（core/logChunks.ts。rows・seconds・gps・baro は、端末の中ではかたまりに分けてある）
  chunks?: { n: number; paths: string[] }
  recording?: boolean
  updatedAt?: number
  fatigue?: FatigueResult | null // 疲れの見分けの結果（走り終わったときに fatigue.ts で出す）。基準を作れなければ null
  sessionId?: string
}

const UNITS = {
  t: '秒（performance.now）',
  wallMs: 'ふつうの時刻（ms）',
  'ax,ay,az': 'm/s²。重力を含む加速度（スマホの座標。x＝画面の右・y＝上の端・z＝画面から外）。W3C の向き（止まっていると上向きに +9.8）にそろえた値で、ウェブは accelerationIncludingGravity × motion.accSign（iOS のウェブは −1）',
  'gx,gy,gz': 'rad/s。角速度。端末の x・y・z 軸まわり（ウェブは rotationRate の alpha・beta・gamma を deg/s から直した）。取れないときは null',
  motion: '生の値の決まりの印（axes.ts）。axes 2 が上の決まり。印のない記録（2026-12-07 より前）は、ウェブの道で gx=beta・gy=gamma・gz=alpha（本当は y・z・x 軸まわり）、加速度はブラウザの値のまま（iOS は符号が逆）。ネイティブ（userAgent に RunFormCoachApp/）は印がなくても上の決まり',
  wear: 'スマホの位置（ホームと /lab/ の設定）。front＝腰の前・おへその下のポーチ、back＝腰の後ろの真ん中。記録だけで、測り方も線も同じ。2026-12-18 より前の記録にはない（前）',
  state: `しくみの状態（${PHONE_STATES.map((s, i) => `${i}=${s}`).join('、')}）`,
  sec: '走っていた秒（一時停止中は進まない。結果の画面の時間）',
  'cadence,bounceCm,brakingMs': '歩/分・cm・m/s。その秒の直近4秒から出した値。brakingMs は、ジャイロがあれば1コマごとに向きを直してから出した値',
  'brakingFixed,gyroLevel': 'm/s。数歩の平均の向きで固定して出したブレーキ（ジャイロで直す前の方法）と、brakingMs をジャイロで直したか（1/0）',
  'regularity,apRegularity': '上下・前後の加速度の、1歩ずらした自己相関（リズムの規則性。疲れの見分けの材料）',
  'ratioV,ratioAP,ratioML': '3方向の揺れの割合（上下・前後・左右のばらつき ÷ 3方向合わせたばらつき）',
  contactMs: 'ms。有効接地時間（上下の加速度が1gを上回っている時間の、1歩ごとの平均。Patoz 2021。本当の接地時間より短く出る）',
  contactMs5: 'ms。contactMs と同じものを、研究と同じく上下の加速度を 5Hz でならしてから数えた値（記録だけ。2026-11-07 より前の記録にはない）',
  fatigue: '疲れの見分けの結果（fatigue.ts）：基準の区間、1分ごとの「いつもと違う度合い」と上下動・ブレーキ・有効接地時間の変化、崩れ始め（秒）',
  'vCadence,vBounce,vBraking,vContact': '線と比べた値（走り始めからのピッチの下がり %・上下動の増え %・ブレーキの増え m/s・接地の割合〔有効接地時間 ÷ 1歩の時間〕の増え %）。判定しない秒は null。2026-11-07 より前の記録の vBounce は cm',
  mount: `判定を止めた付け方の問題（${PHONE_MOUNTS.map((s, i) => `${i}=${s ?? 'なし'}`).join('、')}）。2026-11-09 からは loose は付かない（ゆるいは記録だけ。loose の列と mount:loose の出来事）`,
  loose: 'その秒の付け方の見立てが「ゆるい」（細かい回転 gyroHf が MOUNT.looseGyroHf 以上で、腰以外ではない）なら 1。記録だけで、声にも判定にも使わない。2026-11-09 より前の記録にはない',
  'sinkCm,sinkCt':
    'cm・ms。腰の沈み込み（sink.ts）：その秒の直近4秒の歩ごとの「着地から接地中のいちばん低いところまでの腰の下がり」の真ん中と、同じ見方の着地から離地までの時間の真ん中。記録だけで、声にも判定にも使わない。身長比（%）は Mac で身長で割る。2026-11-17 より前の記録にはない',
  'sideOk,stepL,stepR,effL,effR,peakL,peakR':
    '左右の差（side.ts）：その秒の直近4秒の接地を、骨盤のひねり（上下の軸まわりの角速度の、その接地の真ん中から次の接地の真ん中までの向き）で左右に分けた値。sideOk は1歩ずつの見分けが左右交互の並びと合った割合（0.8 未満の窓は出さない）。' +
    'stepL・stepR は ms で、その足の接地の真ん中から次の足の接地の真ん中まで。effL・effR は ms で、その足の有効接地時間（1gを上回る時間。コマの間を直線でつないで数える）。peakL・peakR は着地の山（g）。' +
    '記録だけで、声にも判定にも使わない。左右差の指数（左 − 右）÷ 平均 は Mac で、何分かまとめてから出す（4秒の窓では左右それぞれ4〜5歩しかなく、ぶれが大きい）。ジャイロがない端末・左右を見分けられない秒は null。2026-11-25 より前の記録にはない',
  'stepHz,gravity,gyroSwing,gyroHf,upX,upY,upZ': '付け方の確認の手がかり（mount.ts の MountFeatures）',
  speed: 'm/s。GPS のならした速さ（外だけ。取れない秒・トレッドミルは null）',
  gate: `速さで判定を止めた理由（${SPEED_GATES.map((s, i) => `${i}=${s ?? '止めていない'}`).join('、')}。noGps=GPS が取れない、noBase=基準の速さを作れなかった、slow・fast=基準の速さから外れた）。トレッドミルは null`,
  'gps:accuracy,speedDevice,stepM,raw,speed,used,altitude,altitudeAccuracy':
    '位置が届くたび（外だけ）：横の誤差 m・端末が出した速さ m/s・前に使った点からの距離 m・ならす前の速さ m/s・ならした速さ m/s・速さに使ったか（1/0）・高さ m・高さの誤差 m',
  'baro:relAltM,kPa':
    '気圧計（iPhone アプリだけ。CMAltimeter の相対の高さ）：気圧計を動かし始めたところからの高さの変わり m（上るとプラス）・気圧 kPa。値が届くたびに1行（届く間隔は端末が決める。実機でまだ確かめていない）。' +
    '記録だけで、声にも判定にも使わない（坂で接地・上下動が変わるかを、あとで確かめるため）。気圧計がない・許可がないときは行がなく、events に baro:none・baro:denied・baro:error が残る。2026-12-18 より前の記録にはない',
  events: '話した言葉、state:状態（しくみの状態の切り替え）、tone:on:項目:テンポ（歩/分）・tone:off:項目（メトロノームを鳴らす・止める）、ref:later:ピッチ（基準を5〜12分の平均に置き換えた）、mount:loose（付け方がゆるいと見えた。記録だけで声にしない）、ref:speed:速さ（基準の速さ m/s。作れなければ none）、gate:on:理由・gate:off（速さで判定を止めた・戻した）、kind:practice:何回目:自分のピッチ・kind:test（ピッチを上げる練習・フォームのテストの走り）。練習のメトロノームは tone:on:practice:テンポ。崩しの撮影（drill.ts）は kind:drill:full|short:extra|base|upper（upper は上半身だけ）と、区間の印 protocol:区間:start・protocol:区間:end（jump1・still・jump2 は走る前・あとのジャンプと立つ間）・protocol:stopped（途中でやめた）・protocol:done。答えつきの記録（/lab/）は kind:drill:lab:base（付け方の区間を続けたときは kind:drill:lab:mount、付け方だけは kind:drill:lab:mountonly、頭の並びは kind:drill:lab:head）で、区間のあいだに走ったまま戻す間は protocol:back。頭の並びの猫背は protocol:hunchEyes（目線は前）・protocol:hunchDown（頭も落とす）。付け方の区間は protocol:付け方（mfix1・mfix2・mup・mside・mloose・mback〔腰の後ろ〕・mfix3）・mstill（じっと立つ）・mdrop（引き下げて放す）・mnormal（付け直したあとのふつう）・msit（腰を落とす）。付け方の区間で言わなかった付け方の確認の声は mount:quiet:言葉。気圧計（iPhone アプリ）は baro:on（動かし始めた）・baro:none（ない）・baro:denied（許可がない）・baro:error 理由',
}

const r = (x: number, k: number) => Math.round(x * k) / k
const n = (x: number | null | undefined, k: number) => (x === null || x === undefined || !Number.isFinite(x) ? null : r(x, k))

export class PhoneLogRecorder {
  log: PhoneLog
  constructor(clock: { perfMs: number; epochMs: number }, device: Omit<PhoneLog['device'], 'gyro'>, where: 'outdoor' | 'treadmill' = 'treadmill') {
    this.log = {
      id: `phone-log-${clock.epochMs}`,
      mode: 'phone',
      startedAt: clock.epochMs,
      clock,
      device: { ...device, gyro: false },
      // 決まりの印。ブラウザの加速度にかけた数は、値を渡す側（screens/PhoneLive.tsx）が書き直す。ネイティブ・模擬データは 1
      motion: { axes: MOTION_AXES, accSign: 1 },
      units: UNITS,
      columns: PHONE_RAW_COLUMNS,
      rows: [],
      secondColumns: PHONE_SECOND_COLUMNS,
      seconds: [],
      events: [],
      where,
      // スマホの位置。走る画面（screens/PhoneLive.tsx）とアプリの中の計算（native/core.ts）が、設定で後ろを選んだときに書き直す
      wear: 'front',
    }
    if (where === 'outdoor') {
      this.log.gpsColumns = PHONE_GPS_COLUMNS
      this.log.gps = []
    }
  }

  gps(f: GpsFix, o: FixOut) {
    if (!this.log.gps) return
    this.log.gps.push([r(f.t, 1000), this.wallMs(f.t), n(f.accuracy, 10), n(f.speed, 100), n(o.stepM, 100), n(o.raw, 100), n(o.speed, 100), o.used ? 1 : 0, n(f.altitude, 10), n(f.altitudeAccuracy, 10)])
  }

  // 気圧計の値を1つ（iPhone アプリだけ）。最初の値で列を作る（ウェブの記録・気圧計のない走りには baro がない）
  baro(t: number, relAltM: number, kPa: number) {
    if (!this.log.baro) {
      this.log.baroColumns = PHONE_BARO_COLUMNS
      this.log.baro = []
    }
    this.log.baro.push([r(t, 1000), this.wallMs(t), n(relAltM, 100), n(kPa, 10000)])
  }

  wallMs(t: number): number {
    return Math.round(this.log.clock.epochMs + (t * 1000 - this.log.clock.perfMs))
  }

  raw(m: PhoneMeasure, state: CoachState) {
    if (m.gx !== undefined) this.log.device.gyro = true
    // 角速度がないコマは null にする
    this.log.rows.push([r(m.t, 1000), this.wallMs(m.t), r(m.ax, 1000), r(m.ay, 1000), r(m.az, 1000), n(m.gx, 10000), n(m.gy, 10000), n(m.gz, 10000), PHONE_STATES.indexOf(state)])
  }

  second(t: number, s: PhoneSample, est: Estimate | null, x: MountFeatures | null, sink: SinkEst | null = null, side: SideEst | null = null) {
    this.log.seconds.push([
      r(t, 1000), this.wallMs(t), s.t,
      n(s.cadence, 10), n(s.bounceCm, 100), n(s.brakingMs, 1000), n(est?.regularity, 1000), n(est?.accRms, 100),
      s.score, s.quiet ? 1 : 0, PHONE_MOUNTS.indexOf(s.mount),
      n(s.values.cadence, 100), n(s.values.bounce, 100), n(s.values.braking, 1000),
      n(x?.stepHz, 1000), n(x?.gravity, 100), n(x?.gyroSwing, 1000), n(x?.gyroHf, 1000), n(x?.up[0], 1000), n(x?.up[1], 1000), n(x?.up[2], 1000),
      n(s.speed, 100), s.gate === undefined ? null : SPEED_GATES.indexOf(s.gate),
      n(est?.brakingFixed, 1000), est ? (est.gyroLevel ? 1 : 0) : null, n(est?.apRegularity, 1000),
      n(est?.ratioV, 1000), n(est?.ratioAP, 1000), n(est?.ratioML, 1000), n(est?.contactMs, 1), n(s.values.contact, 100), n(est?.contactMs5, 1),
      x ? (mountVerdict(x) === 'loose' ? 1 : 0) : null,
      n(sink?.sinkCm, 100), n(sink?.contactMs, 1),
      n(side?.agree, 100), n(side?.stepL, 10), n(side?.stepR, 10), n(side?.effL, 10), n(side?.effR, 10), n(side?.peakL, 1000), n(side?.peakR, 1000),
    ])
  }

  event(t: number, text: string) {
    this.log.events.push([r(t, 1000), text])
  }
}
