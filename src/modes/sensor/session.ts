import type { Level } from '../../core/level'
import type { SensorCounts, SensorLog, SensorPoseAttempt, SensorPoseLog } from '../../core/types'
import { speak, voiceBusy } from '../../core/voice'
import { sensors } from './ble'
import { cadLow } from './contact'
import { ContactCoach, type ContactKey } from './contactCoach'
import type { GpsSec } from './gps'
import { expectedChest, type ExpectLean } from './expect'
import { angleDeg, HeadYield, LeanDetector, type CamValues } from './lean'
import type { Vec3 } from './parse'
import { SensorRecorder } from './log'
import { ANKLES, CONTACT, CONTACT_LOG, HEAD, HUNCH, HUNCH_BY_LEVEL, NO_CHEST, SENSOR_LOG, SENSOR_STALL, SLOTS, type LeanParams } from './params'
import { WAIST_RAW_COLUMNS, type WaistPhone, type WaistRawLog } from './waist'
import { MOTION_AXES } from '../phone/axes'
import { WAIST_SKIP } from './waistSit'

// 1回の走りの間、つないだセンサーの値を記録し、胸で猫背を、頭で頭が前に出たのを見て、その場所を震わせる（runner.ts の SensorRunner から使う）。
// 区切りは外から渡す：立った姿勢を取った時刻（stand）と、走っているか（tick）。カメラ版はカメラの直立の基準と歩数で決めた「走っている」、
// センサーランと腰スマホは、センサーの揺れ（gate.ts）で決める。
// センサーがつながっていなければ何もしない（記録にも sensors を付けない）

// 見る崩れごとの、記録とできごとの名前（胸は前からの名前のまま。古い記録と同じ形で残す）。
// 胸の線はランナーのレベルごと（params.ts の HUNCH_BY_LEVEL。カメラの猫背の線と同じく、レベルで厳しさを変える）。分からなければ HUNCH
type Key = 'chest' | 'head'
// ok：知らせたあと直った（ほめた。2つの立ち方で見ていて、posePraise があるときだけ。いまは頭だけ）
type Names = { stand: string; lean: string; cue: string; ok: string }
const partsFor = (level?: Level): { key: Key; p: LeanParams; ev: Names }[] => [
  { key: 'chest', p: level ? HUNCH_BY_LEVEL[level] : HUNCH, ev: { stand: 'sensor:stand', lean: 'sensor:runLean', cue: 'sensor:hunch', ok: 'sensor:hunchOk' } },
  { key: 'head', p: HEAD, ev: { stand: 'sensor:headStand', lean: 'sensor:headLean', cue: 'sensor:head', ok: 'sensor:headOk' } },
]
// ずれとみなしたとき（胸も頭も同じ名前で、場所を付ける）：sensor:slip 胸 18.2→34.6（ずれを測るもとの基準 → 置き直した基準）
const SLIP = 'sensor:slip'

// 2つの立ち方（params.ts の POSE）。a：いつもの楽な立ち方、b：胸を開いた立ち方
export type PoseName = 'a' | 'b'
// calibrate の結果。retry：差が小さいので測り直す（まだ何も覚えていない）。parts：場所ごとの角度（度。測れなければ null）と見方。
// small：胸の差が小さかったが、b を基準に2つの立ち方の見方のまま見る（前の向きは走り出しの前傾から。lean.ts の setSmall）
export type PoseResult = { retry: boolean; parts: { key: Key; place: string; deg: number | null; mode: 'pose' | 'small' | 'fallback' | 'none' }[] }

const r2 = (x: number) => Math.round(x * 100) / 100
const r4v = (v: Vec3) => v.map((x) => Math.round(x * 1e4) / 1e4) as [number, number, number]
const r2n = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100)
const r1n = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10) / 10)
const r3n = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000)

// 1秒ごとのまとめ（SensorLog の sec）の欄：t・走っているか（1/0）・胸の傾きと基準（度）・頭の傾きと基準・体を曲げている（1/0）・
// 接地の割合・左右の接地時間（ms）・見積もった速さ（km/h）・ピッチ（歩/分）・胸と頭の猫背の割合（2つの立ち方で見たとき。b ＝ 0、a ＝ 1）・
// GPS（センサーランだけ。gps.ts）の速さ（km/h）と横の誤差（m）・高さ（m）と高さの誤差（m）・
// 腰のスマホ（センサーランだけ。waist.ts）の傾き（度。b から。2つの立ち方の差が小さければ向きによらない角度）と、ならした重力の向き（スマホの軸、長さ1）・その1秒に届いた値の数。値がなければ null
// 腰落ち（センサーランの腰のスマホ。記録だけ。waistSit.ts）：直近6秒の窓のピッチ（歩/分）・上下動（cm）・有効接地時間（ms）・接地の割合・上下の加速度の山（g）、
//   同じ速さのふつうの走り（基準）からの接地の割合と山の変わり（%）・見分けの値 wSitIdx・その秒が決まりを満たしたか wSit（1/0）・判定しなかったわけ wSkip（WAIST_SKIP の番号。0 は判定した）・
// 心拍計（センサーランだけ。heart.ts。記録だけ）の心拍 hr（拍/分。つないでいない・HEART.stale 秒より届いていなければ null）・
// 腰の沈み込み（センサーランの腰のスマホ。記録だけ。phone/sink.ts）：直近6秒の窓の、1歩ごとの着地から接地中のいちばん低いところまでの腰の下がりの真ん中 wSink（cm）と、同じ見方の着地から離地までの時間の真ん中 wSinkCt（ms）
export const SEC_COLS = [
  't', 'run', 'chest', 'chestRef', 'head', 'headRef', 'bent', 'df', 'ctL', 'ctR', 'v', 'cad', 'chestIdx', 'headIdx', 'gpsV', 'gpsAcc', 'alt', 'altAcc', 'waist', 'wgx', 'wgy', 'wgz', 'wHz',
  'wCad', 'wBounce', 'wCt', 'wDuty', 'wPeak', 'wDutyPct', 'wPeakPct', 'wSitIdx', 'wSit', 'wSkip', 'hr', 'wSink', 'wSinkCt',
]

// 心拍計から runner.ts が渡すもの：いまの心拍（拍/分。なければ null）と、前の tick から届いた RR 間隔 [届いた t, ms]
export type HeartTick = { bpm: number | null; rr: [number, number][] }

const zeroCounts = (): SensorCounts => ({ chest: 0, head: 0, sit: 0, longL: 0, longR: 0, stride: 0 })

export class SensorSession {
  private rec: SensorRecorder | null = null
  private parts: (ReturnType<typeof partsFor>[number] & { d: LeanDetector; node: number })[]
  private off: () => void
  private offStatus: () => void
  private connected: boolean[]
  // 場所ごとに最後に値が届いた t（つながっている間だけ）と、つながっているのに値が来ないとみなしているか（SENSOR_STALL。記録だけ）
  private lastPacket: (number | null)[]
  private stalled: boolean[]
  // この走りで値が1つでも届いた場所と、走り始めの抜けの合計（ble.ts の lostTotal）。記録の nodes には、この走りの分だけを入れる
  private seen: boolean[] = SLOTS.map(() => false)
  private lostAtStart: number[] = sensors.snapshot().map((v) => v.lostTotal)
  private onEvent: (t: number, text: string) => void
  // 足首の2つで、接地時間が長い（腰が落ちている）・接地時間の左右差を見る（contactCoach.ts）。voice：知らせを声でも言う（カメラ版はトレッドミルで声が出せる）
  private contact = new ContactCoach()
  // 足首で決まった1歩のすべて（速さの式の人ごとの合わせ speedFit.ts と、走り終わりの速さの見積もりに、カメラ版の Live.tsx が使う）
  get contactSteps() {
    return this.contact.steps
  }
  private ankle = { L: SLOTS.findIndex((s) => s.place === ANKLES.L), R: SLOTS.findIndex((s) => s.place === ANKLES.R) }
  private nextSteps = 0
  private nextSec = 0
  private nextBat = 0
  private lastLean: Record<Key, { tilt: number | null; ref: number | null; bent: boolean }> = { chest: { tilt: null, ref: null, bent: false }, head: { tilt: null, ref: null, bent: false } }
  // 2つの立ち方：測った向き（場所ごと）と、そのときのカメラの値。測った回ごとの角度（記録用）
  private poseDirs: Record<PoseName, Partial<Record<Key, Vec3>>> = { a: {}, b: {} }
  private poseCam: Partial<Record<PoseName, CamValues>> = {}
  private poseDegs: Record<Key, (number | null)[]> = { chest: [], head: [] }
  // 測った回ごとの a・b・角度と、b の案内の間に a からいちばん傾いた角度（記録の poseAttempts）。peak：a を測ってから b を測るまで見ている間
  private attempts: Record<Key, SensorPoseAttempt[]> = { chest: [], head: [] }
  private peak: Partial<Record<Key, { a: Vec3; deg: number; done: boolean }>> = {}
  poseTries = 0
  voice = true
  // 震わせるか。false なら、知らせ・ずれ・直ったの振動を出さずに、見分けた結果だけを記録と events に残す
  // （テスト用のページ /lab/ の答えつきの記録。センサーは答え合わせの材料として記録するだけ。2026-11-17 本人の決め）。
  // 知らせの events は、震わせなかった印「 (silent)」を付ける
  haptic = true
  // この走りで知らせた回数（項目ごと）・1時間の上限（core/params.ts の LIMIT.perHour）に達した回数・ずれとみなした回数。
  // 走り終わりのまとめ（runLog.ts の summary）に残す。あとで、知らせを減らしていく決まりを考えるため（いまは数えるだけ）
  readonly counts = { cues: zeroCounts(), capped: zeroCounts(), slips: { chest: 0, head: 0 } }
  private cappedSeen = 0 // 接地のしくみ（engine.capped）のうち、もう数えた件数
  // 胸の猫背を先に：胸が線を越えている・上がってきている間は、頭の知らせを待たせる（lean.ts の HeadYield）
  private headYield = new HeadYield()
  private strideNetOn = false // オーバーストライドの安全網（記録だけ）を越えている間
  private noStepOn = false // 胸のセンサーなしで、足首の歩が止まったので頭を止めている間（NO_CHEST）

  // 胸の、その速さで正しい前傾（expect.ts）を決めるための速さ：ベルトの速さ（入れたとき）、足首のセンサーの見積もり（走っている間の tick ごと、直近 learn 秒）
  private belt: () => number | undefined
  private speeds: { t: number; v: number }[] = []
  // 腰のスマホの向き（センサーランだけ。記録するだけ）
  private waist: WaistPhone | null

  // onEvent：区切り（覚えた・知らせた）を、カメラの記録の events にも残す。level：ランナーのレベル（胸の線を選ぶ）。
  // belt：ベルトの速さ（時速 km。入れていなければ undefined）。waist：腰のスマホの向き（センサーランだけ）
  constructor(onEvent: (t: number, text: string) => void, level?: Level, o: { belt?: () => number | undefined; waist?: WaistPhone | null } = {}) {
    this.parts = partsFor(level).map((x) => ({ ...x, d: new LeanDetector(x.p), node: SLOTS.findIndex((s) => s.place === x.p.place) }))
    this.onEvent = onEvent
    this.belt = o.belt ?? (() => undefined)
    this.waist = o.waist ?? null
    for (const x of this.parts) if (x.p.poseSpeed) x.d.expect = () => this.expectLean()
    this.off = sensors.onPacket((node, t, p) => {
      if (this.stalled[node]) {
        this.stalled[node] = false
        this.onEvent(t, `sensor:resume ${SLOTS[node]?.place} ${(t - (this.lastPacket[node] ?? t)).toFixed(1)}`)
      }
      this.lastPacket[node] = t
      this.seen[node] = true
      if (!this.rec) {
        this.rec = new SensorRecorder(SLOTS.map((s) => ({ place: s.place, name: s.name ?? '' })))
        // 腰のスマホの値の決まりの印（phone/axes.ts）。ブラウザの加速度にかけた数は腰のスマホの読み方から
        if (this.waist) this.rec.log.motion = { axes: MOTION_AXES, accSign: this.waist.accSign }
      }
      this.rec.add(node, t, p.range, p.samples)
      for (const x of this.parts) if (node === x.node) for (const s of p.samples) x.d.sample(t, s.a)
      const side = node === this.ankle.L ? 'L' : node === this.ankle.R ? 'R' : null
      if (side) for (const s of p.samples) this.contact.sample(side, t, s.t / 1000, s.g, s.a)
    })
    // 切れた・戻ったも events に残す（あとで記録を読むとき、値が途切れた理由がわかるように）
    this.connected = sensors.snapshot().map((v) => v.status === 'connected')
    const t0 = performance.now() / 1000
    this.lastPacket = this.connected.map((on) => (on ? t0 : null))
    this.stalled = this.connected.map(() => false)
    this.offStatus = sensors.subscribe(() => {
      const t = performance.now() / 1000
      sensors.snapshot().forEach((v, i) => {
        const now = v.status === 'connected'
        if (now !== this.connected[i]) {
          this.onEvent(t, `sensor:${now ? 'back' : 'lost'} ${v.place}`)
          // つながり直したら、そこから値が来るかを見る。切れている間は見ない（sensor:lost で分かる）
          this.lastPacket[i] = now ? t : null
          this.stalled[i] = false
        }
        this.connected[i] = now
      })
    })
  }

  // その速さで正しい胸の前傾：ベルトの速さ → 足首のセンサーの見積もり（直近 HUNCH.learn 秒の真ん中）→ どちらもなければ速さの分からない値
  private expectLean(): ExpectLean {
    const belt = this.belt()
    if (belt !== undefined && Number.isFinite(belt)) return expectedChest(belt, 'belt')
    const vs = this.speeds.map((x) => x.v).sort((a, b) => a - b)
    return vs.length ? expectedChest(vs[vs.length >> 1], 'sensor') : expectedChest()
  }

  // 胸の記録はいちばん上の stand / runLean / cues、頭は head の中（core/types.ts の SensorLog）
  private slot(key: Key) {
    const log = this.rec!.log
    return key === 'chest' ? log : (log.head ??= { cues: [] })
  }

  // 直立の基準を取り終えた t（カメラ版はカメラの直立の基準、センサーランは胸と頭がじっとした3秒。runner.ts）。
  // 止まっていた最後の sec 秒の、胸と頭の向きを覚える。どれか1つでも覚えたら true
  stand(t: number, sec: number): boolean {
    let any = false
    for (const x of this.parts) {
      if (!x.d.stand(t, sec) || !this.rec) continue
      any = true
      this.slot(x.key).stand = { t: r2(t), base: x.d.base!.map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number] }
      this.onEvent(t, x.ev.stand)
    }
    return any
  }

  // 2つの立ち方の1つ（which）を測り終えた t。止まっていた最後の sec 秒の、胸と頭の向きをとっておく（まだ覚えない。calibrate で決める）。
  // cam：カメラ版で、その3秒のカメラの上体と頭の位置（真ん中の値）。どれか1つでも測れたら true
  pose(which: PoseName, t: number, sec: number, cam: CamValues | null = null): boolean {
    const got: string[] = []
    for (const x of this.parts) {
      const d = x.d.dirOver(t, sec)
      if (!d) continue
      this.poseDirs[which][x.key] = d
      got.push(x.p.place)
      // b の案内の間に、a からどれだけ傾いたか（胸のベルトがゆるい・姿勢を変えなかった、を記録で見分けるため）
      if (which === 'a') this.peak[x.key] = { a: d, deg: 0, done: false }
      else {
        const pk = this.peak[x.key]
        if (pk && !pk.done) pk.deg = Math.max(pk.deg, angleDeg(pk.a, d))
        if (pk) pk.done = true
      }
    }
    if (cam) this.poseCam[which] = cam
    if (got.length) this.onEvent(t, `sensor:pose ${which} ${got.join('・')}${cam ? ` cam ${cam.trunk.toFixed(1)}/${cam.head.toFixed(1)}` : ''}`)
    // 腰のスマホも同じ3秒で測る（測れなくても、胸と頭の結果は変えない）
    if (got.length) this.waist?.pose(which, t, sec)
    return got.length > 0
  }

  // a と b を測り終えたら呼ぶ。final：もう測り直さない（POSE.retries を使い切った）。
  //   胸（なければ頭）の a と b の角度が poseMin より小さく、final でなければ、何も覚えずに retry（呼ぶ側が案内して a から測り直す）。
  //   そうでなければ、場所ごとに：角度が poseMin 以上なら2つの立ち方で見る（pose）。小さい・片方しかないなら、b（なければ a）を立った姿勢にして
  //   今までの見方（fallback。頭は頭の margin のまま）。どちらも記録（pose）と events に残す。覚えた場所が1つでもあれば、stand と同じく stand も残す
  calibrate(t: number, final: boolean): PoseResult {
    this.poseTries++
    const { a, b } = this.poseDirs
    const parts = this.parts.map((x) => {
      const deg = a[x.key] && b[x.key] ? angleDeg(a[x.key]!, b[x.key]!) : null
      this.poseDegs[x.key].push(deg === null ? null : Math.round(deg * 10) / 10)
      return { x, deg }
    })
    // 測った回ごとに残す（測り直しも。前は最後の回だけだった）
    for (const { x, deg } of parts) {
      const pk = this.peak[x.key]
      const da = a[x.key]
      const dbb = b[x.key]
      if (!da && !dbb) continue
      this.attempts[x.key].push({ t: r2(t), try: this.poseTries, ...(da && { a: r4v(da) }), ...(dbb && { b: r4v(dbb) }), deg: deg === null ? null : Math.round(deg * 10) / 10, peak: pk ? Math.round(pk.deg * 10) / 10 : null })
      if (this.rec) this.slot(x.key).poseAttempts = this.attempts[x.key].slice()
    }
    this.peak = {}
    const main = parts.find((y) => y.x.key === 'chest' && y.deg !== null) ?? parts.find((y) => y.deg !== null)
    const degText = parts.map((y) => `${y.x.p.place} ${y.deg === null ? '-' : y.deg.toFixed(1)}`).join(' ')
    this.onEvent(t, `sensor:poseDiff ${degText} try ${this.poseTries}`)
    if (main && main.deg! < main.x.p.poseMin && !final) {
      this.poseDirs = { a: {}, b: {} }
      this.poseCam = {}
      return { retry: true, parts: parts.map((y) => ({ key: y.x.key, place: y.x.p.place, deg: y.deg, mode: 'none' })) }
    }
    const camB = this.poseCam.b?.trunk ?? null
    const out: PoseResult = { retry: false, parts: [] }
    const w = this.waist?.calibrate(t)
    if (w && this.rec) this.rec.log.waist = w
    for (const { x, deg } of parts) {
      const da = a[x.key]
      const db = b[x.key] ?? da
      let mode: 'pose' | 'small' | 'fallback' | 'none' = 'none'
      if (da && b[x.key] && x.d.setPoses(da, b[x.key]!, x.key === 'chest' ? camB : null)) mode = 'pose'
      // 胸の差が小さい：今までの見方にはもどさず、b を基準に見る（params.ts の POSE の説明。頭は今までどおり）
      else if (x.key === 'chest' && da && b[x.key]) {
        x.d.setSmall(da, b[x.key]!, camB)
        mode = 'small'
      } else if (db) {
        x.d.standDir(db)
        mode = 'fallback'
      }
      out.parts.push({ key: x.key, place: x.p.place, deg, mode })
      if (mode === 'none') continue
      const pose = x.d.pose
      this.onEvent(
        t,
        mode === 'pose'
          ? `sensor:pose ${x.p.place} pose ${deg!.toFixed(1)} margin ${pose!.margin.toFixed(1)}`
          : mode === 'small'
            ? `sensor:poseSmall ${x.p.place} ${deg!.toFixed(1)} margin ${pose!.margin.toFixed(1)}`
            : `sensor:poseFallback ${x.p.place} ${deg === null ? '-' : deg.toFixed(1)}`,
      )
      this.onEvent(t, x.ev.stand)
      if (!this.rec) continue
      const slot = this.slot(x.key)
      slot.stand = { t: r2(t), base: r4v(x.d.base!) }
      const log: SensorPoseLog = { t: r2(t), tries: this.poseTries, deg: deg === null ? null : Math.round(deg * 10) / 10, mode, degs: this.poseDegs[x.key].slice() }
      if (da) log.a = r4v(da)
      if (b[x.key]) log.b = r4v(b[x.key]!)
      if (pose) {
        log.margin = Math.round(pose.margin * 10) / 10
        if (x.p.poseLine > 0) log.line = x.p.poseLine
        else log.frac = x.p.poseFrac
      }
      if (this.poseCam.a || this.poseCam.b) log.cam = { ...(this.poseCam.a && { a: this.poseCam.a }), ...(this.poseCam.b && { b: this.poseCam.b }) }
      slot.pose = log
    }
    return out
  }

  // HUNCH.tick 秒ごと（胸と頭で同じ間隔）。running：カメラが歩数で決めた「走っている」。cam：カメラ版で、いまのカメラの上体と頭の位置（胸だけに渡す）。
  // gps：センサーランで、いまの GPS の速さと高さ（1秒ごとのまとめに残すだけ。知らせには使わない）。
  // hr：センサーランで、心拍計の心拍と RR 間隔（記録に残すだけ。知らせには使わない）
  tick(t: number, running: boolean, cam: CamValues | null = null, gps: GpsSec | null = null, hr: HeartTick | null = null) {
    this.tickStall(t)
    // b の案内の間（a を測ってから b を測るまで）に、a からいちばん傾いた角度
    for (const x of this.parts) {
      const pk = this.peak[x.key]
      const u = pk && !pk.done ? x.d.dir() : null
      if (pk && u) pk.deg = Math.max(pk.deg, angleDeg(pk.a, u))
    }
    let chestCued = false
    // 足首のセンサーの速さ（胸の正しい前傾を決めるため。走っている間だけ、直近 HUNCH.learn 秒）
    const v = this.contact.last?.v
    if (running && v !== undefined && Number.isFinite(v)) this.speeds.push({ t, v })
    while (this.speeds.length && t - this.speeds[0].t > HUNCH.learn) this.speeds.shift()
    // 胸のセンサーがない・値が来ていない間は、体を曲げた（立ち止まって物を拾う・靴ひも）を、足首の歩で代わりに見る（params.ts の NO_CHEST）。
    // 越え始めに1回だけ残す：sensor:noStep 2.3（最後の1歩からの秒）。胸の値が来ている走りでは、今までどおり胸だけで見る
    const chestLive = !!this.parts.find((y) => y.key === 'chest')?.d.live(t)
    const noStep = running && !chestLive && this.stepsStopped(t)
    if (noStep && !this.noStepOn) this.onEvent(t, `sensor:noStep ${(t - this.contact.lastStepAt).toFixed(1)}`)
    this.noStepOn = noStep
    for (const x of this.parts) {
      // 頭は、胸で体を曲げたと分かっていれば止める（胸を先に見る）。胸の猫背が線を越えている・上がってきている間は、頭の知らせを待たせる（HeadYield）
      const chest = this.parts.find((y) => y.key === 'chest')
      const head = x.key !== 'chest' && !!chest
      const r = x.d.update(t, running, head && (chest.d.bent(t) || noStep), x.key === 'chest' ? cam : null, head ? () => this.headYield.defer(t, chest.d) : undefined)
      this.lastLean[x.key] = { tilt: r.tilt, ref: r.ref ?? null, bent: !!r.bent }
      // 体を曲げた（物を拾うなど）：走る姿勢ではないので知らせない。記録だけ
      if (r.bend !== undefined) {
        this.rec?.bend(t, r.bend)
        this.onEvent(t, `sensor:bend ${x.p.place} ${r.bend.toFixed(1)}`)
      }
      if (r.learned !== undefined && this.rec) {
        const off = x.d.offset
        const sp = off?.by === 'speed' ? { kmh: off.kmh ?? null, speedBy: off.speedBy, trunk: off.trunk, ...(off.expect !== undefined && { expect: Math.round(off.expect * 10) / 10 }) } : {}
        const dir = x.d.dirBy() ?? undefined
        this.slot(x.key).runLean = { t: r2(t), deg: Math.round(r.learned * 10) / 10, ...(dir && { dir }), ...(off && { offset: Math.round(off.deg * 10) / 10, by: off.by, cam: r1n(off.cam), ...sp }) }
        // 2つの立ち方で見るときは、差し引いた分とその決め方も：sensor:runLean 18.2 offset 19.2 speed 7.6 sensor（胸）・sensor:headLean 7.8 offset 3.0 cap（頭）
        const spText = off?.by === 'speed' ? ` ${off.kmh ?? '-'} ${off.speedBy}` : ''
        this.onEvent(t, `${x.ev.lean} ${r.learned.toFixed(1)}${off ? ` offset ${off.deg.toFixed(1)} ${off.by}${spText}${off.cam !== null ? ` cam ${off.cam.toFixed(1)}` : ''}` : ''}`)
        // その速さで正しい前傾が走り出しの前傾より大きく、走り出しの前傾まで下げた：sensor:expectCap 胸 expect 20.0 run 13.9
        if (off?.expect !== undefined) this.onEvent(t, `sensor:expectCap ${x.p.place} expect ${off.expect.toFixed(1)} run ${r.learned.toFixed(1)}`)
        // 前の向きをどこから決めたか（2つの立ち方の差が小さかった胸・立ち方が1つ）：sensor:runDir 胸 run（走り出しの前傾）・none（向きによらない角度）
        if (dir && dir !== 'pose') this.onEvent(t, `sensor:runDir ${x.p.place} ${dir}`)
      }
      // 人ごとの基準を決めた（胸。走りが落ち着いた settleTo 秒）：sensor:settle 胸 20.3 med 20.3 n 2050 band 15.8〜22.1（med：落ち着いた間の真ん中。足りなければ -）
      if (r.settled) {
        const st = r.settled
        this.onEvent(t, `sensor:settle ${x.p.place} ${st.base.toFixed(1)} med ${st.median === null ? '-' : st.median.toFixed(1)} n ${st.n} band ${st.lo.toFixed(1)}〜${st.hi.toFixed(1)}`)
      }
      // b からの見張り（頭。記録だけで震わせない）：2つの立ち方で見ていたら知らせたことになる：sensor:shadow 頭 13.8
      if (r.shadow && r.tilt !== null) this.onEvent(t, `sensor:shadow ${x.p.place} ${r.tilt.toFixed(1)}`)
      // ずれとみなした：短く3回震わせる（崩れの1秒1回と分ける）。声は出さない。走ったあとの結果の画面で「付け直して」と知らせる（SlipNote.tsx）
      if (r.slip) {
        const { from, to } = r.slip
        this.counts.slips[x.key]++
        if (this.rec) (this.slot(x.key).slips ??= []).push([r2(t), Math.round(from * 10) / 10, Math.round(to * 10) / 10])
        // 2つの立ち方で見ているときは、置き直した基準の猫背の割合も（1 に近ければ、ずれではなく猫背のまま走っていたのかもしれない。あとで確かめる）
        const idx = x.d.index(to)
        this.onEvent(t, `${SLIP} ${x.p.place} ${from.toFixed(1)}→${to.toFixed(1)}${idx !== null ? ` idx ${idx.toFixed(2)}` : ''}`)
        void this.buzz(x.p.place, x.p.slipBuzzCount, x.p.slipBuzzMs)
      }
      if (r.cue && r.tilt !== null) {
        if (x.key === 'chest') chestCued = true
        this.notify(x, t, r.judged ?? r.tilt, !!r.capped) // 線と比べた傾き（胸は直近1秒の平均）を残す
      }
      // 知らせたあと直った：短く2回震わせる（知らせの1秒1回・ずれの0.3秒×3回と分ける）
      if (r.praise) {
        void this.buzz(x.p.place, x.p.praiseBuzzCount, x.p.praiseBuzzMs)
        this.onEvent(t, `${x.ev.ok}${r.tilt !== null ? ` ${r.tilt.toFixed(1)}` : ''}`)
      }
    }
    this.resolveHead(t, running, chestCued)
    this.tickContact(t, running)
    this.waist?.tick(t)
    this.tickLog(t, running, gps, hr?.bpm ?? null)
    // RR 間隔（心拍計。記録だけ）。記録がまだない（センサーの値が届く前）ぶんは捨てる
    if (hr?.rr.length && this.rec) (this.rec.log.hrRR ??= []).push(...hr.rr)
    // 腰のスマホの生の値（テスト期間）を記録へ移す。記録がまだない（センサーの値が届く前）ぶんは捨てる
    const raw = this.waist?.takeRaw()
    if (raw?.length && this.rec) {
      const log: SensorLog & WaistRawLog = this.rec.log
      log.waistRawCols ??= WAIST_RAW_COLUMNS
      ;(log.waistRaw ??= []).push(...raw)
    }
  }

  // 足首の値は届いているのに、1歩が NO_CHEST.stepStop 秒より決まっていない（立ち止まった・かがんだ）。stepRecent 秒より決まっていなければ、
  // 足首のセンサーが1歩を見つけられなくなったのかもしれないので、止めない。まだ1歩も決まっていない（走り出し）・足首の値が来ていないときも false
  private stepsStopped(t: number): boolean {
    const since = t - this.contact.lastStepAt
    if (!(since > NO_CHEST.stepStop && since <= NO_CHEST.stepRecent)) return false
    return [this.ankle.L, this.ankle.R].some((i) => {
      const last = i >= 0 ? this.lastPacket[i] : null
      return last !== null && last !== undefined && t - last <= HUNCH.stale
    })
  }

  // つながっているのに SENSOR_STALL.sec 秒より値が来ない（センサーが固まった）：sensor:stall <場所>（記録だけ。また来たら sensor:resume）
  private tickStall(t: number) {
    this.lastPacket.forEach((last, i) => {
      if (last === null || this.stalled[i] || !this.connected[i] || t - last <= SENSOR_STALL.sec) return
      this.stalled[i] = true
      this.onEvent(t, `sensor:stall ${SLOTS[i]?.place}`)
    })
  }

  // 震わせる（haptic が false なら震わせずに false）
  private buzz(place: string, count: number, ms: number): Promise<boolean> {
    return this.haptic ? sensors.buzz(place, count, ms) : Promise.resolve(false)
  }

  // 崩れを知らせる：その場所を震わせ、記録と events に残す。capped：この知らせで1時間の上限に達した
  private notify(x: SensorSession['parts'][number], t: number, tilt: number, capped: boolean) {
    this.counts.cues[x.key]++
    void this.buzz(x.p.place, x.p.buzzCount, x.p.buzzMs).then((ok) => {
      this.rec?.cue(t, tilt, ok, x.key)
      this.onEvent(t, `${x.ev.cue} ${tilt.toFixed(1)}${!this.haptic ? ' (silent)' : ok ? '' : ' (no buzz)'}`)
    })
    // 1時間の上限に達した（この1時間は、これが最後の知らせ）：sensor:capped 胸
    if (capped) {
      this.counts.capped[x.key]++
      this.onEvent(t, `sensor:capped ${x.p.place}`)
    }
  }

  // 待たせた頭の知らせ（HeadYield）を片づける。待つ間に胸が震えたら、頭の知らせもそれで済ませる。
  // 待ち終わりに、胸が線を越えたまま知らせる長さ続いていれば胸を、そうでなければ頭を震わせる（頭が線の下に戻っていても。待たせた知らせをなくさない）。
  // 胸に替えたら、頭も知らせたものとして、頭の次の知らせまでの間を数え直す
  private resolveHead(t: number, running: boolean, chestCued: boolean) {
    const chest = this.parts.find((y) => y.key === 'chest')
    const head = this.parts.find((y) => y.key === 'head')
    if (!chest || !head) return
    const r = this.headYield.resolve(t, running, chest.d, chestCued)
    if (r === null) return
    if (r !== 'head') head.d.consume(t)
    const x = r === 'head' ? head : r === 'chest' ? chest : null
    const tilt = x ? this.lastLean[x.key].tilt : null
    if (!x || tilt === null) return
    this.onEvent(t, `sensor:yield ${r === 'chest' ? '頭→胸' : '頭'}`)
    this.notify(x, t, tilt, x.d.force(t))
  }

  // 1秒ごとのまとめと、電池の電圧を記録に残す
  private tickLog(t: number, running: boolean, gps: GpsSec | null, bpm: number | null) {
    if (!this.rec) return
    if (t >= this.nextSec) {
      this.nextSec = t + SENSOR_LOG.secEvery
      const c = this.lastLean.chest
      const h = this.lastLean.head
      const m = this.contact.last
      const idx = (key: Key) => r3n(this.parts.find((y) => y.key === key)?.d.index(this.lastLean[key].tilt))
      // 腰落ちの速さ：足首のセンサーの見積もり（走っている間）、なければ GPS。ベルトの速さは使わない（1回入れるだけで、途中で速さを変えると合わなくなる）
      const v = this.contact.last?.v
      const speed = v !== undefined && Number.isFinite(v) ? v : (gps?.v ?? null)
      const chestOver = !!this.parts.find((y) => y.key === 'chest')?.d.over
      const w = this.waist?.second(t, { running, chestOver, v: speed }) ?? null
      const wg = w?.gait
      const ws = w?.sit
      this.rec.second(SEC_COLS, [
        r2(t), running ? 1 : 0, r1n(c.tilt), r1n(c.ref), r1n(h.tilt), r1n(h.ref), c.bent || h.bent ? 1 : 0,
        r3n(m?.df), r1n(m ? m.ctL * 1000 : null), r1n(m ? m.ctR * 1000 : null), r1n(m?.v), r1n(m?.cad), idx('chest'), idx('head'),
        r1n(gps?.v), r1n(gps?.acc), r1n(gps?.alt), r1n(gps?.altAcc),
        r1n(w?.tilt), r3n(w?.g?.[0]), r3n(w?.g?.[1]), r3n(w?.g?.[2]), w ? w.n : null,
        r1n(wg?.cad), r1n(wg?.bounceCm), r1n(wg?.contactMs), r3n(wg?.duty), r3n(wg?.peakG), r1n(ws?.dutyPct), r1n(ws?.peakPct), r2n(ws?.index), ws ? ws.sit : null, ws ? WAIST_SKIP.indexOf(ws.skip) : null,
        bpm, r2n(w?.sink?.sinkCm), r1n(w?.sink?.contactMs),
      ])
    }
    if (t >= this.nextBat) {
      this.nextBat = t + SENSOR_LOG.batteryEvery
      sensors.snapshot().forEach((v, i) => {
        if (v.status === 'connected' && v.battery !== null) this.rec!.battery(t, i, v.battery)
      })
    }
  }

  // 走っている途中の記録（端末へ少しずつ書き出すため。blocks・sec は書き出したら空にしてよい）。まだ値が届いていなければ undefined
  current(): SensorLog | undefined {
    if (!this.rec) return undefined
    this.fillNodes(this.rec.log)
    return this.rec.log
  }

  private fillNodes(log: SensorLog) {
    const views = sensors.snapshot()
    log.nodes.forEach((n, i) => {
      const v = views[i]
      // この走りで値が届かなかった場所（つながらなかった・前の走りでつないだだけ）には、前の版や電池を入れない
      if (!v?.name || !this.seen[i]) return
      if (v.fw) n.fw = v.fw
      // 抜けは、この走りの間の分（つなぎ直しをまたいで数える。前はつなぎ直すと 0 に戻っていた）
      n.lost = v.lostTotal - (this.lostAtStart[i] ?? 0)
      if (v.battery !== null) n.battery = v.battery
    })
  }

  // 接地時間：しくみ（engine.ts）が決めた知らせを、足首の振動と声にする。値の移り変わりは CONTACT_LOG.every 秒ごとに events に残す
  //   sensor:contact sit 2.3（接地が長い。値は平均から標準偏差いくつぶん上か）・sensor:contact longL 16.9（左が長い左右差 %）・
  //   sensor:contact stride 8.2（オーバーストライド。同じ速さの走り出しからピッチが何 % 落ちたか）
  //   sensor:contactOk sit（直った）・sensor:capped sit（1時間の上限に達した。この1時間は知らせない）・
  //   sensor:steps df 0.38 ct 272 L 270 R 275 v 7.4 cad 168 imp 4.1/4.9 drop 1.2 net 1.2（drop：走り出しからのピッチの落ち方 %、net：基準を研究データの下の端より下にしないときの落ち方）
  private tickContact(t: number, running: boolean) {
    for (const c of this.contact.tick(t, running)) {
      for (const place of c.places) void this.buzz(place, c.count, c.ms)
      // 声はカメラの声と重ねない（話している間は振動だけ）
      if (this.voice && !voiceBusy()) speak(c.text)
      if (c.kind === 'cue') this.counts.cues[c.item]++
      this.onEvent(t, c.kind === 'cue' ? `sensor:contact ${c.item} ${c.value?.toFixed(1) ?? ''}` : `sensor:contactOk ${c.item}`)
    }
    const capped: { item: ContactKey; t: number }[] = this.contact.engine.capped
    for (; this.cappedSeen < capped.length; this.cappedSeen++) {
      this.counts.capped[capped[this.cappedSeen].item]++
      this.onEvent(t, `sensor:capped ${capped[this.cappedSeen].item}`)
    }
    const m = this.contact.last
    // オーバーストライドの安全網（記録だけ。params.ts の CONTACT.cadLow）：走り出しの基準では越えないが、基準を研究データの下の端まで上げると越えたとき、
    // 越え始めに1回だけ残す：sensor:strideNet 7.2 base 140 low 150（落ち方 %・走り出しの基準のピッチ・その速さの下の端）
    const net = !!m && m.steadyV && m.cadDropNetHeld > CONTACT.overDrop && !(m.cadDropHeld > CONTACT.overDrop)
    if (net && !this.strideNetOn && m.ref) this.onEvent(t, `sensor:strideNet ${m.cadDropNetHeld.toFixed(1)} base ${m.ref.cad.toFixed(0)} low ${cadLow(m.ref.v).toFixed(0)}`)
    this.strideNetOn = net
    if (m && t >= this.nextSteps) {
      this.nextSteps = t + CONTACT_LOG.every
      const f = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '-')
      this.onEvent(t, `sensor:steps df ${f(m.df, 3)} ct ${f(m.ct * 1000)} L ${f(m.ctL * 1000)} R ${f(m.ctR * 1000)} v ${f(m.v, 1)} cad ${f(m.cad)} imp ${f(m.impL, 1)}/${f(m.impR, 1)} drop ${f(m.cadDrop, 1)} net ${f(m.cadDropNet, 1)}${m.steady ? '' : ' unsteady'}${m.mountDiff ? ' mount' : ''}`)
    }
  }

  // 走り終わり：記録をまとめて返す（値が1つも届かなかったら undefined）
  finish(): SensorLog | undefined {
    this.off()
    this.offStatus()
    this.waist?.stop()
    if (!this.rec) return undefined
    this.rec.finish()
    this.fillNodes(this.rec.log)
    return this.rec.log
  }
}
