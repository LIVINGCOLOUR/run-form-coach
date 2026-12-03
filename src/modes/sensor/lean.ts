import { LIMIT } from '../../core/params'
import { expectedChest, type ExpectLean, type SpeedBy } from './expect'
import { HEAD_YIELD, POSE, type LeanParams } from './params'
import type { Vec3 } from './parse'

// 1個のセンサーの前への傾きで崩れを見分ける（胸＝猫背、頭＝頭が前に出る。数字は params.ts の HUNCH・HEAD）
// 時刻 t はすべて同じ時計の秒（カメラ版では performance.now() の秒）。BLE も画面も持たないので、テストで値を流して確かめられる
//   sample：加速度が届くたびに渡す。ならした向きを重力の向きにする
//   stand：立って止まっていた間（3秒）の終わりに呼ぶ。その間の向きを「立った姿勢」として覚える（2つの立ち方で見るときは setPoses。下）
//   update：tick 秒ごとに、走っているか（カメラ版は、カメラが歩数で決めた「走っている」）を渡す。知らせるときは cue が true
// 傾きは「前への傾き」（符号つき）：走る前傾を覚えた30秒で、立った姿勢から傾いた向きを「前」とし、その向きに沿った角度を見る。
// 横に傾いた（首をかしげた、体をひねった）だけでは増えない。走る前傾が fwdMin 度より小さいときは、傾いた向きがほとんど揺れで決まって
// 本当の前と大きくずれる（2026-11-05：頭 2.9°・胸 6.1° で前の向きが横向きになり、頭が前に出ても数えなかった）ので、向きによらない角度を使う
// 基準（走る前傾）は、線を越えていない間だけ、follow 秒の時定数でゆっくり今の傾きに寄せる。
// ベルトの上でセンサーが少しずつずれていく（2026-11-02 の走りで、胸の傾きが3分半で約15°ずつ増えた。カメラの上体は変わらず）のを吸い、
// 数秒で起きた崩れは線を越えるので知らせる。線を越えている間は基準を動かさないので、崩れたままなら知らせ続ける
// ずれの見張り：次のどちらかで、崩れではなくセンサーの付け位置がずれたとみなし、基準を直近 slipRef 秒の傾きの真ん中の値へ置き直す（slip を返す）
//   ・線を越えていた時間（線の下にいる間は slipDecay 倍の速さで減らす）が slipSec 秒に達した：急にずれて、線を越えたままになった
//   ・基準が、走る前傾（前にずれとみなしたときは、そのときの基準）から slipDrift 度より前へ動いた：少しずつずれて、寄せた基準が動いた。
//     後ろへ動いたのは見ない（鳴りにくくなるだけで、外れた知らせにはならない。基準は寄せて追う）
// 体を曲げた（物を拾う）：傾きが基準 + bend 以上（または、ほかの場所で曲げたと分かった：update の bentElsewhere）なら、走る姿勢ではない。
//   その間と bendAfter 秒あとまでは、知らせず、基準も寄せず、ずれの見張りにも数えない。越え始めてから数えた分もなかったことにする。
//   大きく傾いて知らせるとき（基準 + confirmAbove 以上）は confirmSec 秒待ち、その間に曲げたと分かれば知らせない
//   ・（カメラ版）線を越えて camSlipSec 秒たっても、カメラの上体の前傾が camRise 度、頭の位置（肩→耳の前傾）が camHeadRise 度も、
//     線の下にいた直近 camRef 秒より増えていない：カメラは崩れていないと見ているので、センサーがずれたとみなす（カメラの値がない間は数えず、上の slipSec を待つ）
// 2つの立ち方（setPoses。params.ts の POSE の説明）：stand の代わりに、a「いつもの楽な立ち方」と b「胸を開いた立ち方」の向きを渡す。
//   b を立った姿勢、b から a へ傾く向きを「前（猫背の向き）」、a と b の角度を猫背の大きさにする（走り出しの前傾から前の向きを決めない）。
//   基準として差し引く分：胸（poseSpeed）は、その速さで正しい胸の前傾（expect。params.ts の CHEST_EXPECT。走り出しの前傾にはよらない）。
//   頭は、走る前傾（その向きに沿った、走り出し30秒の真ん中）を poseCap 度までしか差し引かない。
//   線は「基準 + poseLine」（決まった度数。胸）。poseLine が 0 なら「基準 + max(margin（poseMargin）, poseFrac × a と b の角度)」（頭）。ほかのしくみ（寄せる・ずれの見張り・曲げた）は stand と同じ。
//   a と b の角度が poseMin より小さければ覚えずに false（呼ぶ側が測り直すか、b を stand として今までの見方にする）
//   2つの立ち方で見るときだけの、場所ごとの決まり（0 なら今までと同じ。params.ts の HEAD の説明）：
//     線の幅の下限 poseMargin（0 なら margin）・続いたら知らせる長さ poseHold（0 なら hold）・
//     走り出して poseStart 秒から、走る前傾を覚え終わる前でも poseCap を基準にして知らせる（最初から崩れたまま走り出したのを、すぐ知らせる）・
//     知らせたあと線の下に posePraise 秒続けていたら、ほめる（praise）
//   人ごとの基準（胸。params.ts の HUNCH の settleFrom・settleTo）：その速さで正しい前傾（b + expect）を走り出しから基準にし、
//     走り出して settleTo 秒までは寄せない（follow しない）。settleFrom〜settleTo 秒（走りが落ち着く6〜10分）に線の下にいた傾きの真ん中を、
//     よい例の範囲（expect の lo〜hi）の内に収めて、その人の基準にする。そのあとは follow で寄せるが、いつもこの範囲の内まで（悪い形へ寄っていかない）
//   b からの見張り（頭。params.ts の HEAD の shadowB。記録だけ）：2つの立ち方で見られないとき（差が小さい・立ち方が1つ）も、
//     b（立った姿勢）+ poseCap を基準に、線の幅 poseMargin で、2つの立ち方で見るときと同じ決まりで知らせたかを数える（shadow を返す。震わせない）
// 2026-11-02 20:23 と 2026-11-03 15:08 の走りで、胸のセンサーがずれて傾きが +9〜13° 増えた（カメラの上体は変わらず）。わざとの猫背（60秒まで）は置き直さない
// 平らにする（smooth。胸）：線と比べる傾き（越えた・3秒続いた・寄せる・ずれの見張り）は、直近 smooth 秒の傾きの平均。体を曲げたかは、その tick の値で見る
// 1時間の上限（core/params.ts の LIMIT.perHour。しくみ engine.ts と同じ決まり）：走った時間を1時間ずつの枠に切り、知らせが枠の中で上限に達したら、
//   その枠の残りは知らせない（測って、線を越えているかは見続ける。capped を返した tick が、その枠の最後の知らせ）。長い走りで震え続けないため

// bent：体を曲げている（またはその直後）ので見ていない。bend：この tick で曲げ始めたと見た（そのときの傾き。胸の bend を越えたときだけ）
// capped：この知らせで1時間の上限に達した（この1時間は、これが最後の知らせ）
// カメラ版で、カメラが見たいまの値（度）：trunk＝上体（腰の中心→肩の中心）の前傾、head＝頭の位置（手前の肩→耳の前傾）
export type CamValues = { trunk: number; head: number }

// learned：走る前傾を覚えた（度）。offset：2つの立ち方で見るとき、そのうち基準として差し引いた分（度）
// plausible：2つの立ち方で見ているとき、線を越えている向きが猫背としてありうる（ずれの見張りに数えない）
// praise：知らせたあと、線の下に posePraise 秒続けていた（直った。2つの立ち方で見ているときだけ）
// settled：人ごとの基準を決めた（base：決めた基準、median：落ち着いた間の真ん中、n：使った tick の数、lo・hi：収めた範囲）
// shadow：b からの見張り（記録だけ）で、知らせたことになる tick
// judged：線と比べた傾き（smooth があるときの、直近 smooth 秒の平均。なければ tilt と同じなので入れない）
export type LeanStep = { judged?: number; tilt: number | null; cue: boolean; capped?: boolean; praise?: boolean; plausible?: boolean; learned?: number; offset?: number; ref?: number | null; slip?: { from: number; to: number }; bent?: boolean; bend?: number; settled?: { base: number; median: number | null; n: number; lo: number; hi: number }; shadow?: boolean }

// 2つの立ち方で決めた物差し。deg：a と b の角度（猫背の大きさ）、margin：使う線の幅（度）、camB：カメラ版で b のときのカメラの上体の前傾（度）。
// small：a と b の差が小さかった（胸。setSmall）。前の向きは走り出しの前傾から決める
export type PoseScale = { deg: number; margin: number; camB: number | null; small?: boolean }
// 基準として差し引いた分。by：sensor（走る前傾そのまま）・cap（poseCap で抑えた）・speed（その速さで正しい胸の前傾。胸）。
// cam：カメラ版で、カメラの上体の増え（b の立ち姿勢から、度。記録に残すだけ）。kmh・speedBy・trunk：speed のとき、使った速さとその出どころ、よい例の上体（度）
// lo・hi：speed のとき、よい例の上体の範囲を胸の値に直したもの（人ごとの基準を収める範囲）
// expect：speed のとき、その速さで正しい前傾が走り出しの前傾より大きく、走り出しの前傾まで下げた（もとの正しい前傾。下げなければ入れない）
export type PoseOffset = { deg: number; by: 'sensor' | 'cap' | 'speed'; cam: number | null; kmh?: number | null; speedBy?: SpeedBy; trunk?: number; lo?: number; hi?: number; expect?: number }

const DEG = 180 / Math.PI
const RECENT_SEC = 10 // rising のために残す傾きの長さ（秒）。HEAD_YIELD.riseSec より長く
const norm = (v: Vec3): Vec3 | null => {
  const n = Math.hypot(v[0], v[1], v[2])
  return n > 1e-6 ? [v[0] / n, v[1] / n, v[2] / n] : null
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
// 2つの向きの間の角度（度）
export const angleDeg = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * DEG
const median = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

export class LeanDetector {
  private lp: Vec3 | null = null
  private recent: { t: number; a: Vec3 }[] = [] // 立った姿勢を覚えるための、直近の生の加速度
  private keep: number
  base: Vec3 | null = null // 立った姿勢の重力の向き
  fwd: Vec3 | null = null // 前の向き（立った姿勢の向きと直角）。決まらなければ null
  runLean: number | null = null // 覚えた走る前傾（度）
  ref: number | null = null // いまの基準（走る前傾から、ゆっくり寄せたもの）
  private runSec = 0 // 走った時間（秒）
  private learnUs: Vec3[] = [] // 走る前傾を覚える間の、重力の向き
  private lastT: number | null = null
  private lastSample = -Infinity // 最後に値が届いた t
  private overSince: number | null = null
  private lastCue = -Infinity
  private overAcc = 0 // 線を越えていた時間（秒。線の下にいる間は減らす）
  private tilts: { t: number; v: number }[] = [] // 直近 slipRef 秒の傾き（置き直す先を決める）
  private anchor: number | null = null // ずれを測るもと（走る前傾。ずれとみなしたら、そのときの基準）
  private overAccAtStart = 0 // 線を越え始めたときの overAcc（曲げたと分かったら、ここへ戻す）
  private waitSince: number | null = null // 大きく傾いて知らせるのを待ち始めた t
  private bendUntil = -Infinity // この t までは曲げている（その直後）とみなす
  private bending = false // 前の tick で、曲げている間だった
  private camUnder: { t: number; v: CamValues }[] = [] // 線の下にいた間のカメラの値（直近 camRef 秒）
  private camOver: CamValues[] = [] // 線を越えてからのカメラの値
  slips = 0 // ずれとみなして基準を置き直した回数
  pose: PoseScale | null = null // 2つの立ち方で見ているとき（setPoses）。stand で覚えたときは null
  offset: PoseOffset | null = null // 2つの立ち方で見ているとき、走る前傾のうち基準として差し引いた分
  private camLearn: number[] = [] // 2つの立ち方で見るカメラ版：走る前傾を覚える間の、カメラの上体の前傾
  private sides: { t: number; v: number }[] = [] // 直近 slipRef 秒の横の傾き（2つの立ち方で見るとき）
  private streak = 0 // 続けて知らせた回数（2つの立ち方で見るときの、知らせ直す間隔をのばすため）
  // 胸（poseSpeed）：覚えるときに呼び、その速さで正しい前傾を返す（session.ts が速さを渡す）。なければ速さの分からない値（講師の速さ）
  expect: (() => ExpectLean) | null = null
  private hourCues = { hour: -1, n: 0 } // いまの1時間の枠（走った時間 ÷ 3600）で知らせた回数（LIMIT.perHour の上限）
  private underSince: number | null = null // 線の下に入った t
  private owed = false // 知らせたあと、まだほめていない（2つの立ち方で見るとき、posePraise）
  private lastRef: number | null = null // 前の update で使った基準（rising で線と比べる）
  private recentTilts: { t: number; v: number }[] = [] // 線と比べた tick の傾き（rising。直近 HEAD_YIELD.riseSec 秒ほど）
  band: { lo: number; hi: number } | null = null // 人ごとの基準を収める範囲（胸。settleTo があって、expect が範囲を返したとき）
  settled = false // 人ごとの基準を決めた（それまでは寄せない）
  private settleBuf: number[] = [] // 落ち着いた間（settleFrom〜settleTo 秒）に線の下にいた傾き
  private smoothBuf: { t: number; v: number }[] = [] // 直近 smooth 秒の傾き（線と比べる平均を出す。走っていない・値がない・曲げている間は捨てる）
  // b からの見張り（shadowB。記録だけ）：越え始めた t・最後に知らせたことにした t・続けた回数・線の下に入った t・ずれで動かした分・1時間の枠
  private sh = { over: null as number | null, last: -Infinity, streak: 0, under: null as number | null, shift: 0, hour: -1, n: 0 }
  readonly p: LeanParams
  private readonly perHour: number

  // keepSec：立った姿勢を覚えるのに、さかのぼる長さの上限（秒）。perHour：1時間の知らせの上限（テストで外すためだけに渡す）
  constructor(p: LeanParams, keepSec = 5, perHour = LIMIT.perHour) {
    this.keep = keepSec
    this.p = p
    this.perHour = perHour
  }

  sample(t: number, a: Vec3) {
    const k = this.p.ema
    this.lastSample = t
    this.lp = this.lp === null ? [...a] : [this.lp[0] * (1 - k) + a[0] * k, this.lp[1] * (1 - k) + a[1] * k, this.lp[2] * (1 - k) + a[2] * k]
    this.recent.push({ t, a })
    while (this.recent.length && t - this.recent[0].t > this.keep) this.recent.shift()
  }

  // 止まっていた [t - sec, t] の加速度の平均の向き（覚えない）。足りなければ null
  dirOver(t: number, sec: number): Vec3 | null {
    const xs = this.recent.filter((x) => x.t >= t - sec && x.t <= t)
    if (xs.length < this.p.standMin) return null
    const sum: Vec3 = [0, 0, 0]
    for (const x of xs) for (let i = 0; i < 3; i++) sum[i] += x.a[i]
    return norm(sum)
  }

  // 立って止まっていた [t - sec, t] の加速度の平均の向きを覚える。足りなければ覚えずに false
  stand(t: number, sec: number): boolean {
    const b = this.dirOver(t, sec)
    if (!b) return false
    this.standDir(b)
    return true
  }

  // 2つの立ち方：a（いつもの楽な立ち方）と b（胸を開いた立ち方）の重力の向き。camB：カメラ版で、b のときのカメラの上体の前傾（度）。
  // 角度が poseMin より小さい（姿勢を変えられていない）か、向きが決まらなければ、何も覚えずに false
  setPoses(a: Vec3, b: Vec3, camB: number | null = null): boolean {
    const deg = angleDeg(a, b)
    if (!(deg >= this.p.poseMin)) return false
    const c = dot(a, b)
    const fwd = norm([a[0] - c * b[0], a[1] - c * b[1], a[2] - c * b[2]])
    if (!fwd) return false
    this.standDir(b)
    this.fwd = fwd
    const margin = this.p.poseLine > 0 ? this.p.poseLine : Math.max(this.p.poseMargin > 0 ? this.p.poseMargin : this.p.margin, this.p.poseFrac * deg)
    this.pose = { deg, margin, camB: camB !== null && Number.isFinite(camB) ? camB : null }
    return true
  }

  // 2つの立ち方の差が poseMin より小さかった（胸。params.ts の POSE の説明）：b を立った姿勢（基準）にして、2つの立ち方の見方のまま見る。
  // 前（猫背）の向きは、走る前傾を覚えるときに、b から走っている重力の向きへ決める（fwdMin より小さければ、向きによらない b からの角度）
  setSmall(a: Vec3, b: Vec3, camB: number | null = null) {
    const deg = angleDeg(a, b)
    this.standDir(b)
    const margin = this.p.poseLine > 0 ? this.p.poseLine : Math.max(this.p.poseMargin > 0 ? this.p.poseMargin : this.p.margin, this.p.poseFrac * deg)
    this.pose = { deg, margin, camB: camB !== null && Number.isFinite(camB) ? camB : null, small: true }
  }

  // 前の向きをどこから決めたか：pose（b→a）・run（走り出しの前傾。差が小さい・立ち方が1つ）・none（決まらず、向きによらない角度）。まだなら null
  dirBy(): 'pose' | 'run' | 'none' | null {
    if (this.pose && !this.pose.small) return 'pose'
    if (this.runLean === null) return null
    return this.fwd ? 'run' : 'none'
  }

  // b→a の向きと直角な（横の）傾き（度）。2つの立ち方で見ていなければ null
  side(u: Vec3): number | null {
    if (!this.pose || !this.base || !this.fwd) return null
    const b = this.base
    const f = this.fwd
    const c = Math.max(-1, Math.min(1, dot(u, b)))
    const s: Vec3 = [b[1] * f[2] - b[2] * f[1], b[2] * f[0] - b[0] * f[2], b[0] * f[1] - b[1] * f[0]]
    const d: Vec3 = [u[0] - c * b[0], u[1] - c * b[1], u[2] - c * b[2]]
    return Math.atan2(dot(d, s), c) * DEG
  }

  // 線を越えている向きが、猫背としてありうるか（2つの立ち方で見ているときだけ）：
  //   b→a に沿った傾き（差し引いた走る前傾を除く）が min(poseIdxMin × 差, 線の幅)〜poseSlipIdx × 差 で、横の傾きが max(poseSlipSide, poseSlipSideFrac × 差) 以下。
  //   下の端を線の幅までにするのは、線が決まった度数（poseLine）のとき、差が大きい人の線のすぐ上の猫背を、ずれの見張りに数えないため（params.ts の POSE の説明）。
  //   1歩ごとの揺れで割合が一瞬はみ出すので、直近 slipRef 秒の傾きと横の傾きの真ん中の値で見る
  //   差が小さかったとき（small）は、差の代わりに max(差, POSE.smallScale) を物差しにする（差がほとんど 0 だと、線を越えた前傾をすぐずれとみなすため）
  private plausible(): boolean {
    const pose = this.pose!
    const p = this.p
    const deg = pose.small ? Math.max(pose.deg, POSE.smallScale) : pose.deg
    const along = median(this.tilts.map((x) => x.v)) - (this.offset?.deg ?? 0)
    const side = Math.abs(median(this.sides.map((x) => x.v)))
    return along >= Math.min(p.poseIdxMin * deg, pose.margin) && along <= p.poseSlipIdx * deg && side <= Math.max(p.poseSlipSide, p.poseSlipSideFrac * deg)
  }

  // 線の幅（度）：2つの立ち方で見ているときは poseLine（0 なら max(poseMargin（0 なら margin）, poseFrac × 角度)）、そうでなければ margin
  margin(): number {
    return this.pose?.margin ?? this.p.margin
  }

  // 猫背の割合（b ＝ 0、a ＝ 1）。2つの立ち方で見ていないか、差が小さかったか、傾きがなければ null
  index(tilt: number | null = this.tilt()): number | null {
    return this.pose && !this.pose.small && tilt !== null ? tilt / this.pose.deg : null
  }

  // 立った姿勢の向き b を覚える（stand と setPoses から）。前の向きと走る前傾も覚え直す
  standDir(b: Vec3) {
    this.base = b
    this.pose = null
    this.offset = null
    this.camLearn = []
    this.streak = 0
    this.underSince = null
    this.owed = false
    this.sides = []
    // 立ち直したら、前の向きと走る前傾も覚え直す
    this.fwd = null
    this.runLean = null
    this.ref = null
    this.runSec = 0
    this.learnUs = []
    this.overAcc = 0
    this.tilts = []
    this.anchor = null
    this.camUnder = []
    this.camOver = []
    this.band = null
    this.settled = false
    this.settleBuf = []
    this.smoothBuf = []
    this.sh = { over: null, last: -Infinity, streak: 0, under: null, shift: 0, hour: -1, n: 0 }
  }

  // 重力の向き u の、立った姿勢からの傾き（度）。前の向きがあれば、それに沿った符号つきの角度
  private angle(u: Vec3, fwd: Vec3 | null): number {
    const b = this.base!
    const c = Math.max(-1, Math.min(1, dot(u, b)))
    if (!fwd) return Math.acos(c) * DEG
    const d: Vec3 = [u[0] - c * b[0], u[1] - c * b[1], u[2] - c * b[2]]
    return Math.atan2(dot(d, fwd), c) * DEG
  }

  // いまのならした重力の向き（長さ1）。値が来ていなければ null
  dir(): Vec3 | null {
    return this.lp ? norm(this.lp) : null
  }

  // t の時点で、値が届いているか（最後の値が stale 秒より古くない）。立った姿勢を覚える前でも、届いていれば true
  // （session.ts：胸のセンサーがない・値が来ていない間は、体を曲げたかを足首の歩で代わりに見る）
  live(t: number): boolean {
    return t - this.lastSample <= this.p.stale
  }

  // 立った姿勢からの、いまの傾き（度）。覚える前や、値が来ていないときは null
  tilt(): number | null {
    const u = this.dir()
    return this.base && u ? this.angle(u, this.fwd) : null
  }

  // 走る前傾を覚える：前の向き（傾いた向きの平均）を決め、その向きに沿った傾きの真ん中の値を走る前傾にする
  private learnNow(): number {
    const b = this.base!
    const m: Vec3 = [0, 0, 0]
    for (const u of this.learnUs) {
      const c = dot(u, b)
      for (let i = 0; i < 3; i++) m[i] += u[i] - c * b[i]
    }
    const n = this.learnUs.length
    // 2つの立ち方で見ているときは、前の向きは決まっている（b から a へ）。差が小さかったときは、立ち方が1つのときと同じく走り出しの前傾から
    if (!this.pose || this.pose.small) {
      const size = Math.asin(Math.min(1, Math.hypot(m[0], m[1], m[2]) / n)) * DEG
      this.fwd = size >= this.p.fwdMin ? norm(m) : null
    }
    return median(this.learnUs.map((u) => this.angle(u, this.fwd)))
  }

  // 2つの立ち方で見るとき、基準として差し引く分：胸（poseSpeed）は、その速さで正しい胸の前傾（走り出しの前傾にはよらない）。
  // 頭は、走る前傾を poseCap 度まで。カメラ版でカメラの上体の値が camMin 件あれば、カメラの上体の増え（b の立ち姿勢から）も記録に残す
  private poseOffset(runLean: number): PoseOffset {
    const p = this.p
    const cam = this.pose?.camB !== null && this.pose?.camB !== undefined && this.camLearn.length >= p.camMin ? median(this.camLearn) - this.pose.camB : null
    if (p.poseSpeed) {
      const e = this.expect?.() ?? expectedChest()
      // 走り出しの前傾を上限にする（2026-11-14 本人の決め「走りの前傾を上限にする」）。正しい前傾が、実際に走った前傾より大きいと、
      //   線がふだんの走りよりずっと前になり、胸の知らせが走りの間ずっと出なくなる（11-14 18:37：正しい前傾 20.0° に走り出しの胸 13.9°、線 25° に胸 8〜14°）。
      //   下げるだけで、上げはしない（猫背のまま走り出しても、猫背を基準にしない）
      const capped = e.deg > runLean
      return { deg: capped ? runLean : e.deg, by: 'speed', cam, kmh: e.kmh, speedBy: e.by, trunk: e.trunk, ...(e.lo !== undefined && e.hi !== undefined && { lo: e.lo, hi: e.hi }), ...(capped && { expect: e.deg }) }
    }
    return runLean <= p.poseCap ? { deg: runLean, by: 'sensor', cam } : { deg: p.poseCap, by: 'cap', cam }
  }

  // t の時点で、曲げている（その直後）とみているか
  bent(t: number): boolean {
    return t < this.bendUntil
  }

  // いまの1時間の枠で、知らせの上限（LIMIT.perHour）に達しているか
  full(): boolean {
    return this.hourCues.hour === Math.floor(this.runSec / 3600) && this.hourCues.n >= this.perHour
  }

  // 外から決めた知らせを、知らせたものとして数える（session.ts：待たせた頭の知らせを、胸か頭で知らせたとき）。
  // 次の知らせまでの間・1時間の上限・ほめるのも、ふつうの知らせと同じに数える。戻り値は、この知らせで1時間の上限に達したか
  force(t: number): boolean {
    const hour = Math.floor(this.runSec / 3600)
    if (this.hourCues.hour !== hour) this.hourCues = { hour, n: 0 }
    this.lastCue = t
    this.streak++
    if (this.pose && this.p.posePraise > 0) this.owed = true
    return ++this.hourCues.n >= this.perHour
  }

  // 知らせたものとして、次の知らせまでの間（続けて知らせた回数による間ののびも）を数え直す。震わせず、1時間の上限にも数えない
  // （session.ts：頭の知らせを胸の知らせに替えたとき、頭をすぐあとに震わせない）
  consume(t: number) {
    this.lastCue = t
    this.streak++
  }

  // b からの見張り（shadowB。記録だけ）：基準 ＝ b + min(走る前傾, poseCap)（覚える前は poseCap）+ ずれで動かした分、線の幅 poseMargin（0 なら margin）。
  // 2つの立ち方で見るときと同じく、poseHold（0 なら hold）秒続いたら知らせたことにし、越えたままなら cooldown ごと、
  // 続けて poseBackoffAfter 回のあとは poseBackoffEvery 秒ごと。線の下に poseBackoffReset 秒いたら数え直す。1時間の上限も同じ
  private shadowStep(t: number, tilt: number): boolean {
    const p = this.p
    const sh = this.sh
    const ref = (this.runLean === null ? p.poseCap : Math.min(this.runLean, p.poseCap)) + sh.shift
    const line = ref + (p.poseMargin > 0 ? p.poseMargin : p.margin)
    if (tilt <= line) {
      sh.over = null
      sh.under ??= t
      if (t - sh.under >= p.poseBackoffReset) sh.streak = 0
      return false
    }
    sh.under = null
    sh.over ??= t
    const hold = p.poseHold > 0 ? p.poseHold : p.hold
    const every = sh.streak >= p.poseBackoffAfter ? p.poseBackoffEvery : p.cooldown
    const hour = Math.floor(this.runSec / 3600)
    if (sh.hour !== hour) Object.assign(sh, { hour, n: 0 })
    if (sh.n >= this.perHour || t - sh.over < hold || t - sh.last < every) return false
    sh.last = t
    sh.streak++
    sh.n++
    return true
  }

  // 線を越えているか（いまの tick で。走っていない・曲げている間は越えていない）
  get over(): boolean {
    return this.overSince !== null
  }

  // 線を越えたまま、知らせる長さ（hold。2つの立ち方で見るときは poseHold、0 なら hold）続いているか。
  // HeadYield が待たせた頭の知らせを胸に替えるのは、このときだけ（一瞬の胸の跳ねで胸を震わせない。core/params.ts の CUE.sustain）
  sustained(t: number): boolean {
    const hold = this.pose && this.p.poseHold > 0 ? this.p.poseHold : this.p.hold
    return this.overSince !== null && t - this.overSince >= hold
  }

  // 上がってきているか：直近 sec 秒に、傾きが線（基準 + 線の幅）を越えた tick がある、または平均が 基準 + frac × 線の幅 以上
  // （session.ts：胸の猫背が上がってきている間は、頭の知らせを待たせる。params.ts の HEAD_YIELD）
  rising(t: number, sec: number, frac: number): boolean {
    if (this.lastRef === null) return false
    const xs = this.recentTilts.filter((x) => x.t > t - sec).map((x) => x.v)
    if (!xs.length) return false
    const line = this.margin()
    return xs.some((v) => v > this.lastRef! + line) || xs.reduce((a, b) => a + b, 0) / xs.length >= this.lastRef + frac * line
  }

  // bentElsewhere：ほかの場所（胸）で、体を曲げたと分かっている。cam：カメラ版で、いまのカメラの値。なければ null。
  // defer：知らせる直前に呼ぶ。true なら、この tick は知らせない（線を越えたままなら、次の tick でまた聞く。session.ts：胸の猫背を先に、頭を待たせる）
  update(t: number, running: boolean, bentElsewhere = false, cam: CamValues | null = null, defer?: () => boolean): LeanStep {
    const dt = this.lastT === null ? 0 : Math.max(0, Math.min(1, t - this.lastT))
    this.lastT = t
    const u = t - this.lastSample > this.p.stale ? null : this.dir()
    const tilt = u && this.base ? this.angle(u, this.fwd) : null
    const out: LeanStep = { tilt, cue: false, ref: this.ref }
    if (!running || tilt === null || !u) {
      this.overSince = null
      this.waitSince = null
      this.bending = false
      this.recentTilts = []
      this.smoothBuf = []
      this.sh.over = null
      return out
    }
    this.runSec += dt
    const p = this.p
    // 体を曲げた：知らせず、基準・ずれの見張り・走る前傾の覚え込みにも使わない
    const big = p.bend > 0 && tilt >= (this.ref ?? this.runLean ?? 0) + p.bend
    if (big || bentElsewhere) {
      if (big && !this.bending) out.bend = tilt
      this.bendUntil = t + p.bendAfter
    }
    if (t < this.bendUntil) {
      if (this.overSince !== null) this.overAcc = this.overAccAtStart
      this.recentTilts = []
      this.smoothBuf = []
      this.overSince = null
      this.waitSince = null
      this.sh.over = null
      this.bending = true
      out.bent = true
      return out
    }
    this.bending = false
    // 線と比べる傾き（smooth があれば直近 smooth 秒の平均。1歩ごとの揺れで、線の下に一瞬入って数え直すのを防ぐ。params.ts の HUNCH の説明）
    let judged = tilt
    if (p.smooth > 0) {
      this.smoothBuf.push({ t, v: tilt })
      while (t - this.smoothBuf[0].t >= p.smooth) this.smoothBuf.shift()
      judged = this.smoothBuf.reduce((a, x) => a + x.v, 0) / this.smoothBuf.length
      out.judged = judged
    }
    if (this.runLean === null) {
      if (this.runSec >= p.skip && this.runSec < p.skip + p.learn) {
        this.learnUs.push(u)
        if (this.pose?.camB !== null && this.pose?.camB !== undefined && cam && Number.isFinite(cam.trunk)) this.camLearn.push(cam.trunk)
      }
      if (this.runSec >= p.skip + p.learn) {
        if (this.learnUs.length >= p.learnMin) {
          this.runLean = this.learnNow()
          // 2つの立ち方で見るときは、走る前傾をそのまま基準にしない（胸はその速さで正しい前傾、頭は上限まで。猫背のまま走り出しても、猫背を基準にしない）
          this.offset = this.pose ? this.poseOffset(this.runLean) : null
          const start = this.offset ? this.offset.deg : this.runLean
          this.ref = start
          this.anchor = start
          // 胸：人ごとの基準は、落ち着いてから決め、よい例の範囲の内に収める（それまでは寄せない）
          const o = this.offset
          this.band = p.settleTo > 0 && o?.lo !== undefined && o.hi !== undefined ? { lo: Math.min(o.lo, start), hi: Math.max(o.hi, start) } : null
          out.learned = this.runLean
          if (this.offset) out.offset = this.offset.deg
          out.ref = this.ref
          out.tilt = this.tilt()
        } else this.runSec = p.skip // 取れた傾きが足りない（値が途切れていた）：もう一度ためる
        this.learnUs = []
        this.camLearn = []
        return out
      }
      // b からの見張り（記録だけ）：2つの立ち方で見ないときも、poseStart 秒から見る
      if (!this.pose && p.shadowB && p.poseStart > 0 && this.runSec >= p.poseStart) out.shadow = this.shadowStep(t, judged)
      // 2つの立ち方で見ていて poseStart 秒走ったら、覚え終わる前から知らせる（基準は差し引く上限の poseCap。覚えた基準はそれより大きくならない）
      if (!(this.pose && p.poseStart > 0 && this.runSec >= p.poseStart)) return out
    }
    // learning：走る前傾を覚えている間（poseStart から）。基準を寄せず、ずれも見張らない
    const learning = this.runLean === null
    const ref = learning ? p.poseCap : (this.ref ?? this.runLean!)
    if (!learning && !this.pose && p.shadowB) out.shadow = this.shadowStep(t, judged)
    this.tilts.push({ t, v: judged })
    while (t - this.tilts[0].t > p.slipRef) this.tilts.shift()
    this.lastRef = ref
    this.recentTilts.push({ t, v: judged })
    while (t - this.recentTilts[0].t > RECENT_SEC) this.recentTilts.shift()
    if (this.pose) {
      this.sides.push({ t, v: this.side(u) ?? 0 })
      while (t - this.sides[0].t > p.slipRef) this.sides.shift()
    }
    const camOk = p.camSlipSec > 0 && cam !== null && Number.isFinite(cam.trunk) && Number.isFinite(cam.head)
    if (judged > ref + this.margin()) {
      this.underSince = null
      if (this.overSince === null) {
        this.overSince = t
        this.overAccAtStart = this.overAcc
        this.camOver = []
      }
      if (camOk) this.camOver.push(cam!)
      // 2つの立ち方で見ているとき：向きが猫背としてありうる（b→a の向きに沿い、割合が poseIdxMin〜poseSlipIdx、横の傾きが小さい）間は、
      // ずれの見張り（slipSec）に数えない。猫背のまま走っても、ずれとみなして黙らない
      const plausible = this.pose !== null && this.plausible()
      if (this.pose) out.plausible = plausible
      if (!plausible) this.overAcc += dt
      // 知らせ直す間隔：2つの立ち方で見ているときは、続けて poseBackoffAfter 回知らせたら poseBackoffEvery 秒ごとにする
      const every = this.pose && this.streak >= p.poseBackoffAfter ? p.poseBackoffEvery : p.cooldown
      const hold = this.pose && p.poseHold > 0 ? p.poseHold : p.hold
      // 1時間の枠が変わったら数え直す。上限に達した枠では知らせない
      const hour = Math.floor(this.runSec / 3600)
      if (this.hourCues.hour !== hour) this.hourCues = { hour, n: 0 }
      if (this.hourCues.n < this.perHour && t - this.overSince >= hold && t - this.lastCue >= every && !defer?.()) {
        // 越えて最初の知らせで大きく傾いているときは、曲げる途中かもしれないので少し待つ（越えたままの知らせ直しは待たない）
        const wait = p.confirmAbove > 0 && p.confirmSec > 0 && this.lastCue < this.overSince && judged >= ref + p.confirmAbove
        if (wait) this.waitSince ??= t
        if (!wait || t - this.waitSince! >= p.confirmSec) {
          this.lastCue = t
          this.streak++
          this.waitSince = null
          out.cue = true
          if (++this.hourCues.n >= this.perHour) out.capped = true
          if (this.pose && p.posePraise > 0) this.owed = true
        }
      }
    } else {
      this.overSince = null
      this.waitSince = null
      this.overAcc = Math.max(0, this.overAcc - dt * p.slipDecay)
      // 線の下に poseBackoffReset 秒いたら、続けて知らせた回数を数え直す（一瞬下に入っただけでは戻さない）
      this.underSince ??= t
      if (t - this.underSince >= p.poseBackoffReset) this.streak = 0
      // 知らせたあと、線の下に posePraise 秒続けていたら、ほめる（1回の崩れに1回）
      if (this.owed && t - this.underSince >= p.posePraise) {
        this.owed = false
        out.praise = true
      }
      // 線の下にいる間だけ、基準を今の傾きへゆっくり寄せる（follow が 0 なら寄せない）
      // 2つの立ち方で見ているときは、向きが猫背としてありうる間は前へ寄せない（ゆっくり猫背になったのを基準に吸わない）。後ろへはいつも寄せる
      // 人ごとの基準を落ち着いてから決めるとき（band）：決めるまでは寄せず、落ち着いた間の傾きをためる。決めたあとは範囲の内まで寄せる
      if (this.band && !learning && !this.settled) {
        if (this.runSec >= p.settleFrom) this.settleBuf.push(judged)
      } else if (p.follow > 0 && !learning) {
        let next = ref + (judged - ref) * Math.min(1, dt / p.follow)
        if (this.band) next = Math.min(this.band.hi, Math.max(this.band.lo, next))
        // 今までの見方（立ち方が1つ・頭の差が小さい）：前に傾き続けている間（HEAD_YIELD の rising。直近 riseSec 秒に線を越えた tick がある、
        // または平均が 基準 + riseFrac × 線の幅 以上）は、前へ寄せない（2026-11-16 本人の決め「前に傾き続ける間は止める」。11-14 18:53 は、
        // 体ごと前に傾けた 19:01 の間に、線の下にいた tick で基準が 70秒で +2.7° 寄った）。後ろへはいつも寄せる
        const leaning = !this.pose && next > ref && this.rising(t, HEAD_YIELD.riseSec, HEAD_YIELD.riseFrac)
        if (!(this.pose && next > ref && this.plausible()) && !leaning) this.ref = next
      }
      if (camOk) {
        this.camUnder.push({ t, v: cam! })
        while (t - this.camUnder[0].t > p.camRef) this.camUnder.shift()
      }
    }
    // 落ち着いた（settleTo 秒走った）：線の下にいた傾きの真ん中を、よい例の範囲の内に収めて、人ごとの基準にする。足りなければ、その速さで正しい前傾のまま
    if (this.band && !learning && !this.settled && this.runSec >= p.settleTo) {
      this.settled = true
      const n = this.settleBuf.length
      const mid = n >= p.settleMin ? median(this.settleBuf) : null
      if (mid !== null) this.ref = Math.min(this.band.hi, Math.max(this.band.lo, mid))
      out.settled = { base: this.ref!, median: mid, n, lo: this.band.lo, hi: this.band.hi }
      this.settleBuf = []
    }
    // 崩れではなく、センサーがずれた：基準を今の傾きへ置き直し、ずれのせいで知らせ続けないようにする（slipSec・slipDrift が 0 なら見張らない）
    const long = p.slipSec > 0 && this.overAcc >= p.slipSec
    // 2つの立ち方で見ているときは、向きが猫背としてありうる間は、ずれとみなさない
    const drift = p.slipDrift > 0 && this.ref !== null && this.ref - (this.anchor ?? this.runLean!) >= p.slipDrift && !(this.pose && this.plausible())
    // カメラ版：越えて camSlipSec 秒たち、カメラの値が camMin 件ずつあって、線の下にいた間より camRise 度も増えていなければ、ずれ
    const camSlip =
      p.camSlipSec > 0 &&
      this.overSince !== null &&
      t - this.overSince >= p.camSlipSec &&
      this.camOver.length >= p.camMin &&
      this.camUnder.length >= p.camMin &&
      median(this.camOver.map((x) => x.trunk)) - median(this.camUnder.map((x) => x.v.trunk)) < p.camRise &&
      median(this.camOver.map((x) => x.head)) - median(this.camUnder.map((x) => x.v.head)) < p.camHeadRise
    if (!learning && (long || drift || camSlip)) {
      const from = this.anchor ?? this.runLean!
      const before = this.ref ?? from
      this.ref = median(this.tilts.map((x) => x.v))
      // 付け位置がずれた分だけ、人ごとの基準の範囲と b からの見張りの基準も動かす。落ち着いた間の傾きは、ずれる前のものなので捨てる
      const moved = this.ref - before
      if (this.band) this.band = { lo: this.band.lo + moved, hi: this.band.hi + moved }
      this.settleBuf = []
      this.sh.shift += moved
      this.anchor = this.ref
      this.overAcc = 0
      this.overSince = null
      this.waitSince = null
      this.camOver = []
      this.streak = 0
      this.owed = false
      this.slips++
      out.cue = false
      out.slip = { from, to: this.ref }
    }
    out.ref = learning ? ref : this.ref
    return out
  }
}

// 胸の猫背を頭より先に（params.ts の HEAD_YIELD）。頭が知らせる直前に defer を呼ぶ（頭の LeanDetector.update の defer）。
// 胸が線を越えている・上がってきているときは、頭の知らせを HEAD_YIELD.hold 秒まで待たせる（待たせている間は、ずっと待たせる）。
// tick ごとに resolve を呼ぶ：待つ間に胸が知らせたら 'done'（頭もそれで済ませる）。待ち終わりに、胸が線を越えたまま知らせる長さ（hold）続いていれば 'chest'
// （胸を震わせる。胸の次の知らせまでの間は見ない。胸が1時間の上限なら頭）、そうでなければ 'head'（頭を震わせる。上がってきているだけ・一瞬越えただけの胸には替えない）。
// 走りが止まったら、言わずに終える
export class HeadYield {
  private from: number | null = null // 待たせ始めた t

  defer(t: number, chest: LeanDetector): boolean {
    if (this.from !== null) return true
    if (!chest.over && !chest.rising(t, HEAD_YIELD.riseSec, HEAD_YIELD.riseFrac)) return false
    this.from = t
    return true
  }

  // chestCued：この tick に胸が知らせた
  resolve(t: number, running: boolean, chest: LeanDetector, chestCued: boolean): 'done' | 'chest' | 'head' | null {
    if (this.from === null) return null
    if (!running) {
      this.from = null
      return null
    }
    if (chestCued) {
      this.from = null
      return 'done'
    }
    if (t - this.from < HEAD_YIELD.hold) return null
    this.from = null
    return chest.sustained(t) && !chest.full() ? 'chest' : 'head'
  }
}
