// 確かめ（腰のスマホの角速度の並びと、スマホの向き）。結果は sim/result-phone-axes.md（手で直さない）
// 2026-12-07 に、この結果からアプリの読み方を直した（src/modes/phone/sensor.ts の toMeasure・axes.ts）。①〜⑧は前の読みで書いた記録（印 motion のないもの）を見る。
//   ⑨で、同じ記録を新しい読みのアプリ（ブラウザが出したはずの値を toMeasure に通す道と、Mac の道具が使う axes.ts の currentPhoneLog の道）に流し、
//   ⑤⑥の「直す」側の数と同じになるかと、付け方の確認の「腰以外」が何回出るかを数える
//
// 1つ目：ウェブの道（DeviceMotionEvent の rotationRate）で記録した gx・gy・gz は、本当は端末の y・z・x 軸まわりか（別の係の主張）。
//   間違っていると仮定して、次の材料で反証を探す：
//   ① 一次情報（WebKit・Chromium のソースと W3C の仕様。読んだ URL・行はこのファイルの SOURCES に書き、結果にも出す）
//   ② 記録 A：止まっている・ゆっくり動かす間の重力の向きの回り方（dĝ/dt = −ω × ĝ）に合う並び（別の係と同じ考え。式はここで書き直した）
//   ③ 記録 B：止まった2つの時点の重力の向きの変わりを、間の角速度を積み重ねて当てる（微分でなく積分。別の材料）
//   ④ 記録 C：ネイティブの道（iPhone アプリ。Core Motion の rotationRate.x・y・z をそのまま渡す）の記録で、同じ見方が「そのまま」を選ぶか
//   ⑤ 記録 D：足首のセンサー（左右が分かる）と同時の記録で、side.ts の左右の見分けが、並びを直す前と後でどれだけ足首と合うか
//   そのうえで、並びに依存するアプリの計算（signal.ts の levelled → brakingMs、side.ts、mount.ts の gyroSwing）が、過去の記録でどれだけ変わるか
// 2つ目：腰の前のポーチに横向きに入れたスマホの向き（上の端が体の左か右か）を、記録から見分けられるか
//   ⑥ 上の端を左と決めたときに、重力で画面の向きまで決まるか（式と、仮想のスマホで確かめる）
//   ⑦ 前後の向き（＝上の端の左右）を走りの動きから決める候補を、研究データ（RBDS）の仮想のスマホ（向きの正解がある）で試し、
//     過去の記録に当てて、候補どうし・窓どうしでそろうかを見る。過去の記録には向きの正解がない。外の走り出しの加速（GPS の速さで大きさを確かめる）は正解の候補
//   ⑧ 上の端の左右（前後の符号）で結果が変わるアプリの計算の一覧
//
// 動かし方：RBDS_DIR=~/Developer/research-data/rbds npx vitest run --config sim/vitest.config.ts sim/phone-axes.sim.ts
//   記録の置き場所は RFC_RUNS_DIR（既定 ~/Developer/research-data/runs）。RBDS_DIR がなければ ⑦ の仮想のスマホは飛ばす
//   2026-12-02 19:33・19:35 の2本（device.sim、シミュレータの作りもの）は使わない
import { expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { estimate, isRunning, resample, type PhoneMeasure } from '../src/modes/phone/signal'
import { mountFeatures, mountVerdict } from '../src/modes/phone/mount'
import { sideSteps } from '../src/modes/phone/side'
import { MOUNT, PHONE, SIDE } from '../src/modes/phone/params'
import { toMeasure, type MotionLike } from '../src/modes/phone/sensor'
import { currentPhoneLog, currentSensorWaist, legacyPhonePath, legacySensorPath, MOTION_AXES, webAccSign, type MotionMark } from '../src/modes/phone/axes'
import { PhoneRun } from '../src/modes/phone/session'
import { decodeBlock } from '../src/modes/sensor/log'
import { StepDetector } from '../src/modes/sensor/contact'
import { loadPelvisRun, mul, rotY, smoothRun, virtualPhone, type Mat, type Place, type PhoneOpts } from './phone-data'

const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')
const RBDS = process.env.RBDS_DIR
const OUT = process.env.SIM_OUT ?? 'sim/result-phone-axes.md'

type V3 = [number, number, number]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: V3): V3 => {
  const n = norm(a) || 1
  return [a[0] / n, a[1] / n, a[2] / n]
}
const sc = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const meanV = (xs: V3[]): V3 => {
  const s: V3 = [0, 0, 0]
  for (const x of xs) for (let k = 0; k < 3; k++) s[k] += x[k]
  return sc(s, 1 / (xs.length || 1))
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}
const quant = (xs: number[], q: number) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN
}
const corr = (a: number[], b: number[]) => {
  const ma = mean(a)
  const mb = mean(b)
  let sab = 0
  let saa = 0
  let sbb = 0
  for (let i = 0; i < a.length; i++) {
    sab += (a[i] - ma) * (b[i] - mb)
    saa += (a[i] - ma) ** 2
    sbb += (b[i] - mb) ** 2
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0
}
const angDeg = (a: V3, b: V3) => (Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * 180) / Math.PI
const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '–')
const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '–')

// ---- 一次情報（2026-12-07 に読んだもの。ソースは scratchpad に落として行を確かめた） ----
const SOURCES = [
  '- WebKit（iOS の Safari・Bluefy・iOS の Chrome はどれも WebKit）。main の 2026-09-29 の版（DeviceMotionClientIOS.mm の最後のコミット dfd2908e）：',
  '  - `Source/WebCore/platform/ios/WebCoreMotionManager.mm` 243行：`client->motionChanged(…, totalAccel.x * kGravity, …, rad2deg(rotationRate.x), rad2deg(rotationRate.y), rad2deg(rotationRate.z))`。54行 `kGravity = 9.80665`（正の数）。https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/ios/WebCoreMotionManager.mm',
  '  - `Source/WebCore/platform/ios/DeviceMotionClientIOS.mm` 97・123行：`motionChanged(…, xRotationRate, yRotationRate, zRotationRate)` → `DeviceMotionData::RotationRate::create(*xRotationRate, *yRotationRate, *zRotationRate)`。https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/ios/DeviceMotionClientIOS.mm',
  '  - `Source/WebCore/dom/DeviceMotionData.h` 71〜85行：`RotationRate::create(alpha, beta, gamma)`。→ **alpha = Core Motion の x、beta = y、gamma = z**',
  '  - 同じ 243行で、重力を含む加速度は Core Motion の値（伏せずに置くと z = −1 g）に +9.80665 をかけるだけなので、iOS のウェブの accelerationIncludingGravity は W3C の例（画面を上に置くと z = +9.8）と**符号がそろって逆**（UIKit の UIAcceleration の説明：背を下に置くと z = −1。https://developer.apple.com/documentation/uikit/uiacceleration）',
  '- Chromium（Android の Chrome）。main（2026-12-07 に取得）：',
  '  - `third_party/blink/renderer/modules/device_orientation/device_motion_event_pump.cc` 165〜168行：`DeviceMotionEventRotationRate::Create(RadToDeg(gyro.x), RadToDeg(gyro.y), RadToDeg(gyro.z))`、`device_motion_event_rotation_rate.cc` 35行 `Create(double alpha, double beta, double gamma)`。→ **alpha = x、beta = y、gamma = z**。https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/modules/device_orientation/device_motion_event_pump.cc',
  '- W3C の仕様（Editor\'s Draft、https://w3c.github.io/deviceorientation/ の 6.3.2 DeviceMotionEventRotationRate）：「alpha の getter は x axis rotation rate を返す」「beta は y」「gamma は z」。→ 仕様も **alpha = x**',
  '- MDN（https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEventRotationRate/alpha）は「alpha は Z 軸まわり」と書いていて、仕様と実装に合わない。2026-12-07 より前のアプリの `src/modes/phone/sensor.ts` の説明（alpha が z 軸、beta が x 軸、gamma が y 軸）はこちらと同じ読み方だった（いまは直した。⑨）',
  '- ネイティブの道：`ios/RunFormCoach/RunFormCoach/RunEngine.swift` 187〜188行・`SensorEngine.swift` 206〜207行は `gx: m.rotationRate.x, gy: m.rotationRate.y, gz: m.rotationRate.z`（並びはそのまま）、加速度は 229・259行で −9.80665 をかける（W3C の向きにそろう）',
]

// ---- 記録 ----
type Path = 'native' | 'ios-web' | 'android-web'
interface Rec {
  name: string
  path: Path
  ua: string
  ms: PhoneMeasure[] // 記録のまま
  accSign: 1 | -1 // 加速度を W3C の向き（止まっていると上向き +9.8）にするためにかける数（一次情報から。iOS のウェブは −1）
  events: [number, string][]
  gps?: { t: number; speed: number | null }[]
  ankle?: { L: [number, number][]; R: [number, number][] } // 足首の接地（着地・離地。スマホの時計、秒）
  kind: 'phone' | 'sensor'
  marked: boolean // 新しい決まりの印（motion.axes ≥ 2）がある記録。①〜⑧の前の読みの確かめには使わず、⑨だけで使う
  raw: { rows: (number | null)[][]; cols: string[]; ua?: string; events: [number, string][]; motion?: MotionMark } // 記録の生の値のまま（⑨で使う）
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)
function rowsToMs(rows: (number | null)[][], cols: readonly string[]): PhoneMeasure[] {
  const [it, ix, iy, iz, gx, gy, gz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  const out: PhoneMeasure[] = []
  for (const r of rows) {
    const t = num(r[it])
    const ax = num(r[ix])
    const ay = num(r[iy])
    const az = num(r[iz])
    if (t === undefined || ax === undefined || ay === undefined || az === undefined) continue
    const m: PhoneMeasure = { t, ax, ay, az }
    const w = [num(r[gx]), num(r[gy]), num(r[gz])]
    if (w.every((x) => x !== undefined)) {
      m.gx = w[0]
      m.gy = w[1]
      m.gz = w[2]
    }
    out.push(m)
  }
  out.sort((a, b) => a.t - b.t)
  return out
}

// 足首のセンサーの接地（アプリの sensor/contact.ts の StepDetector。すねのジャイロの振り出しの山から着地・離地を決める。RBDS の床反力で合わせた見つけ方）。
// 時刻はセンサーの時計 → スマホの時計：ブロックの届いた時刻（最初の1件）とセンサーの時刻の差の下側 5%（60 秒ごと）を足す
function ankleStance(blocks: [number, number, string][], node: number): [number, number][] {
  const smp: { t: number; g: V3; a: V3 }[] = []
  const offs: { at: number; off: number }[] = []
  for (const [tp, nd, b64] of blocks) {
    if (nd !== node) continue
    const xs = decodeBlock(b64)
    if (!xs.length) continue
    offs.push({ at: tp, off: tp - xs[0].t / 1000 })
    for (const x of xs) smp.push({ t: x.t / 1000, g: x.g as V3, a: x.a as V3 })
  }
  if (smp.length < 500) return []
  smp.sort((p, q) => p.t - q.t)
  const bins = new Map<number, number[]>()
  for (const o of offs) {
    const k = Math.floor(o.at / 60)
    if (!bins.has(k)) bins.set(k, [])
    bins.get(k)!.push(o.off)
  }
  const keys = [...bins.keys()].sort((p, q) => p - q)
  const offK = new Map(keys.map((k) => [k, quant(bins.get(k)!, 0.05)]))
  const off0 = median(offs.map((o) => o.off))
  const offOf = (ts: number) => {
    const at = ts + off0
    let best = keys[0]
    for (const k of keys) if (Math.abs(k * 60 + 30 - at) < Math.abs(best * 60 + 30 - at)) best = k
    return offK.get(best)!
  }
  const det = new StepDetector()
  det.running = true
  const out: [number, number][] = []
  for (const x of smp) {
    det.sample(x.t, x.g, x.a)
    for (const st of det.steps()) out.push([st.ic + offOf(st.ic), st.to + offOf(st.to)])
  }
  return out
}

function loadRecs(): { recs: Rec[]; skipped: string[] } {
  const recs: Rec[] = []
  const skipped: string[] = []
  if (!existsSync(RUNS)) return { recs, skipped: [`${RUNS} がない`] }
  const files = readdirSync(RUNS).filter((x) => /^rfc-(phone|sensor)-.*\.json$/.test(x)).sort()
  for (const file of files) {
    const j = JSON.parse(readFileSync(join(RUNS, file), 'utf8'))
    const L = j.log ?? j
    const name = file.replace(/_(phone|sensor)-log-\d+\.json$/, '')
    if (file.startsWith('rfc-phone-')) {
      const ua: string = L.device?.userAgent ?? ''
      if (L.device?.sim !== undefined || /autostart/.test(ua)) {
        skipped.push(`${name}（device.sim、作りもの）`)
        continue
      }
      const path: Path = /RunFormCoachApp\//.test(ua) ? 'native' : /iPhone|iPad/.test(ua) ? 'ios-web' : 'android-web'
      const ms = rowsToMs(L.rows, L.columns)
      const gi = L.gpsColumns ? { t: L.gpsColumns.indexOf('t'), s: L.gpsColumns.indexOf('speed') } : null
      const gps = gi && L.gps ? (L.gps as (number | null)[][]).map((r) => ({ t: r[gi.t] as number, speed: (r[gi.s] as number | null) ?? null })) : undefined
      const marked = (L.motion?.axes ?? 0) >= MOTION_AXES
      recs.push({ name, path, ua, ms, accSign: marked ? 1 : path === 'ios-web' ? -1 : 1, events: L.events ?? [], gps, kind: 'phone', marked, raw: { rows: L.rows, cols: L.columns, ua, events: L.events ?? [], motion: L.motion } })
    } else {
      const s = L.sensors ?? {}
      const nodes: { place: string; name: string }[] = s.nodes ?? []
      const ankle = (place: string) => {
        const i = nodes.findIndex((n) => n.place === place && n.name)
        return i >= 0 && Array.isArray(s.blocks) ? ankleStance(s.blocks, i) : []
      }
      const A = { L: ankle('左足首').sort((p, q) => p[0] - q[0]), R: ankle('右足首').sort((p, q) => p[0] - q[0]) }
      if (s.waistRaw && s.waistRawCols) {
        // センサーランの腰の iPhone。記録に機種の欄はないが、ウェブ（Bluefy）で動かした（iPhone アプリは 2026-12-02 から）
        const marked = (s.motion?.axes ?? 0) >= MOTION_AXES
        const path: Path = legacySensorPath(L.events) === 'native' ? 'native' : 'ios-web'
        recs.push({ name, path, ua: '（記録になし。Bluefy の見込み）', ms: rowsToMs(s.waistRaw, s.waistRawCols), accSign: marked || path === 'native' ? 1 : -1, events: L.events ?? [], kind: 'sensor', ankle: A, marked, raw: { rows: s.waistRaw, cols: s.waistRawCols, events: L.events ?? [], motion: s.motion } })
      } else if (A.L.length > 50 && A.R.length > 50) {
        // 腰のスマホのモードと同時に動かしたセンサーの記録（同じページ・同じ時計）：あとで腰スマホの記録に足首を付ける
        recs.push({ name, path: 'ios-web', ua: '', ms: [], accSign: -1, events: L.events ?? [], kind: 'sensor', ankle: A, marked: false, raw: { rows: [], cols: [], events: L.events ?? [] } })
      }
    }
  }
  // 足首だけの記録を、同じ名前（時刻）の腰スマホの記録に付ける
  for (const r of recs.filter((x) => x.kind === 'sensor' && !x.ms.length)) {
    const ph = recs.find((x) => x.kind === 'phone' && x.name.replace('rfc-phone-', '') === r.name.replace('rfc-sensor-', ''))
    if (ph) ph.ankle = r.ankle
  }
  return { recs: recs.filter((x) => x.ms.length), skipped }
}

// ---- 角速度の並び（48通り：本当の ω_k = 符号_k × 記録の値[並び_k]） ----
const PERMS = [
  [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
]
interface Map3 {
  p: number[]
  s: number[]
}
const MAPS: Map3[] = PERMS.flatMap((p) => [0, 1, 2, 3, 4, 5, 6, 7].map((b) => ({ p, s: [b & 1 ? -1 : 1, b & 2 ? -1 : 1, b & 4 ? -1 : 1] })))
const AX = ['gx', 'gy', 'gz']
const label = (m: Map3) => `x←${m.s[0] < 0 ? '−' : '+'}${AX[m.p[0]]}, y←${m.s[1] < 0 ? '−' : '+'}${AX[m.p[1]]}, z←${m.s[2] < 0 ? '−' : '+'}${AX[m.p[2]]}`
const ID: Map3 = { p: [0, 1, 2], s: [1, 1, 1] }
// 主張：記録の gx は本当は y 軸まわり、gy は z、gz は x。→ 本当の x ← gz、y ← gx、z ← gy
const CLAIM: Map3 = { p: [2, 0, 1], s: [1, 1, 1] }
const isSame = (a: Map3, b: Map3) => a.p.every((v, i) => v === b.p[i]) && a.s.every((v, i) => v === b.s[i])
const mapW = (m: Map3, w: V3): V3 => [m.s[0] * w[m.p[0]], m.s[1] * w[m.p[1]], m.s[2] * w[m.p[2]]]
const fixMs = (ms: PhoneMeasure[], m: Map3, accSign = 1): PhoneMeasure[] =>
  ms.map((x) => {
    const o: PhoneMeasure = { t: x.t, ax: x.ax * accSign, ay: x.ay * accSign, az: x.az * accSign }
    if (x.gx !== undefined) {
      const w = mapW(m, [x.gx, x.gy!, x.gz!])
      o.gx = w[0]
      o.gy = w[1]
      o.gz = w[2]
    }
    return o
  })
// その道で「本当の軸」にする並び（一次情報から）
const truthMap = (p: Path) => (p === 'native' ? ID : CLAIM)

// 途切れ（0.1 秒より長い間）と角速度の欠けで切る
function chunksOf(ms: PhoneMeasure[], minSec: number): PhoneMeasure[][] {
  const out: PhoneMeasure[][] = []
  let cur: PhoneMeasure[] = []
  for (const m of ms) {
    if (m.gx === undefined || (cur.length && m.t - cur[cur.length - 1].t > 0.1)) {
      if (cur.length && cur[cur.length - 1].t - cur[0].t >= minSec) out.push(cur)
      cur = []
      if (m.gx === undefined) continue
    }
    cur.push(m)
  }
  if (cur.length && cur[cur.length - 1].t - cur[0].t >= minSec) out.push(cur)
  return out
}
const movAvg = (xs: V3[], k: number): V3[] =>
  xs.map((_, i) => {
    const a = Math.max(0, i - k)
    const b = Math.min(xs.length - 1, i + k)
    return meanV(xs.slice(a, b + 1))
  })

// ② 記録 A：dĝ/dt = −ω × ĝ（止まっている・ゆっくり動かす間）。R² = 1 − Σ|残り|² ÷ Σ|dĝ/dt|²
const FS = 50
function fitDeriv(ms: PhoneMeasure[], tol = 0.06) {
  const pts: { a: V3; da: V3; w: V3 }[] = []
  const mags = ms.map((m) => Math.hypot(m.ax, m.ay, m.az))
  const g0 = median(mags)
  for (const ch of chunksOf(ms, 2)) {
    const r = resample(ch, FS)
    if (!r.gyro) continue
    const A = movAvg(r.acc as V3[], 5)
    const W = movAvg(r.gyro as V3[], 5)
    const raw = r.acc as V3[]
    for (let i = 7; i < A.length - 7; i++) {
      let quiet = true
      for (let j = i - 7; j <= i + 7 && quiet; j++) if (Math.abs(norm(raw[j]) - g0) > tol * g0) quiet = false
      if (!quiet) continue
      if (norm(W[i]) < 0.2) continue
      const u0 = unit(A[i - 2])
      const u1 = unit(A[i + 2])
      const da = sc([u1[0] - u0[0], u1[1] - u0[1], u1[2] - u0[2]], FS / 4)
      pts.push({ a: unit(A[i]), da, w: W[i] })
    }
  }
  const den = pts.reduce((s, q) => s + dot(q.da, q.da), 0)
  const score = (m: Map3) => {
    let e = 0
    for (const q of pts) {
      const c = cross(mapW(m, q.w), q.a)
      const r: V3 = [q.da[0] + c[0], q.da[1] + c[1], q.da[2] + c[2]]
      e += dot(r, r)
    }
    return 1 - e / den
  }
  const all = MAPS.map((m) => ({ m, r2: score(m) })).sort((a, b) => b.r2 - a.r2)
  return { n: pts.length, best: all[0], second: all[1], id: score(ID), claim: score(CLAIM) }
}

// ③ 記録 B：止まった2つの時点（0.5 秒以上）の重力の向き。間の角速度を積み重ねて、後の向きを当てる（度）
function rodrigues(v: V3): Mat {
  const th = norm(v)
  if (th < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const [x, y, z] = sc(v, 1 / th)
  const c = Math.cos(th)
  const s = Math.sin(th)
  const C = 1 - c
  return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]]
}
const appT = (a: Mat, v: V3): V3 => [a[0][0] * v[0] + a[1][0] * v[1] + a[2][0] * v[2], a[0][1] * v[0] + a[1][1] * v[1] + a[2][1] * v[2], a[0][2] * v[0] + a[1][2] * v[1] + a[2][2] * v[2]]
function fitStatic(ms: PhoneMeasure[]) {
  const pairs: { err: Map<Map3, number>; deg: number; gap: number }[] = []
  const g0 = median(ms.map((m) => Math.hypot(m.ax, m.ay, m.az)))
  for (const ch of chunksOf(ms, 2)) {
    const r = resample(ch, FS)
    if (!r.gyro) continue
    const acc = r.acc as V3[]
    const gyr = r.gyro as V3[]
    const h = 12 // ±0.24 秒
    const still = acc.map((_, i) => {
      if (i < h || i >= acc.length - h) return false
      const ms2 = acc.slice(i - h, i + h + 1).map(norm)
      const ws = gyr.slice(i - h, i + h + 1).map(norm)
      return Math.max(...ms2) - Math.min(...ms2) < 0.04 * g0 && mean(ws) < 0.08
    })
    const segs: { a: number; b: number }[] = []
    for (let i = 0; i < still.length; i++) {
      if (!still[i]) continue
      let j = i
      while (j + 1 < still.length && still[j + 1]) j++
      if (j - i >= 0.3 * FS) segs.push({ a: i, b: j })
      i = j
    }
    for (let k = 0; k + 1 < segs.length; k++) {
      const s1 = segs[k]
      const s2 = segs[k + 1]
      const gap = (s2.a - s1.b) / FS
      if (gap > 10) continue
      const g1 = unit(meanV(acc.slice(s1.a, s1.b + 1)))
      const g2 = unit(meanV(acc.slice(s2.a, s2.b + 1)))
      const deg = angDeg(g1, g2)
      if (deg < 10) continue
      const bias = meanV([...gyr.slice(s1.a, s1.b + 1), ...gyr.slice(s2.a, s2.b + 1)])
      const err = new Map<Map3, number>()
      for (const m of MAPS) {
        let Q: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
        const bm = mapW(m, bias)
        for (let i = s1.b; i < s2.a; i++) {
          const w = mapW(m, gyr[i])
          Q = mul(Q, rodrigues(sc([w[0] - bm[0], w[1] - bm[1], w[2] - bm[2]], 1 / FS)))
        }
        err.set(m, angDeg(appT(Q, g1), g2))
      }
      pairs.push({ err, deg, gap })
    }
  }
  const key = (m: Map3) => MAPS.find((x) => isSame(x, m))!
  const medOf = (m: Map3) => median(pairs.map((p) => p.err.get(key(m))!))
  const ranked = MAPS.map((m) => ({ m, e: medOf(m) })).sort((a, b) => a.e - b.e)
  return {
    n: pairs.length,
    turn: median(pairs.map((p) => p.deg)),
    best: ranked[0],
    second: ranked[1],
    id: medOf(ID),
    claim: medOf(CLAIM),
    claimWins: pairs.filter((p) => p.err.get(key(CLAIM))! < p.err.get(key(ID))!).length,
  }
}

// ---- 走っている窓（4 秒、2 秒ごと）。アプリの見る役（記録のまま）が走っていると言う窓 ----
function runWindows(ms: PhoneMeasure[], step = 2): PhoneMeasure[][] {
  const out: PhoneMeasure[][] = []
  for (const ch of chunksOf(ms, PHONE.window)) {
    let a = 0
    for (let t0 = ch[0].t; t0 + PHONE.window <= ch[ch.length - 1].t; t0 += step) {
      while (a < ch.length && ch[a].t < t0) a++
      let b = a
      while (b < ch.length && ch[b].t < t0 + PHONE.window) b++
      const w = ch.slice(a, b)
      if (w.length < PHONE.window * 30) continue
      const e = estimate(w)
      if (e && isRunning(e, 140)) out.push(w)
    }
  }
  return out
}

// ⑤ 足首と、side.ts の左右。side の接地の真ん中（t）が、どちらの足首の接地（着地〜離地）の中にあるかを正解にする（両方・どちらでもないときは数えない）
function sideVsAnkle(wins: PhoneMeasure[][], ankle: { L: [number, number][]; R: [number, number][] }, m: Map3, accSign: 1 | -1) {
  const prev = SIDE.minAgree
  SIDE.minAgree = 0
  let n = 0
  let same = 0
  let none = 0
  const agree: number[] = []
  const inside = (xs: [number, number][], t: number) => {
    let lo = 0
    let hi = xs.length - 1
    let r = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (xs[mid][0] <= t) {
        r = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return r >= 0 && xs[r][1] >= t
  }
  try {
    for (const w of wins) {
      const s = sideSteps(fixMs(w, m, accSign))
      if (!s) continue
      agree.push(s.agree)
      for (const st of s.steps) {
        const l = inside(ankle.L, st.t)
        const r = inside(ankle.R, st.t)
        if (l === r) {
          none++
          continue
        }
        n++
        if ((l ? 'L' : 'R') === st.side) same++
      }
    }
  } finally {
    SIDE.minAgree = prev
  }
  return { n, same, none, agree: median(agree) }
}

// ⑦ 前後の向きの候補（窓ごと）。U：上（W3C の向きの加速度の平均）、F：見る役の forward（前後の符号を決める基準）、L = U × F
const CUES = ['aF·dv', 'aF·v', 'wL·v', 'wL·dv', 'wU·wF', 'wU·aL', 'wF·v', 'wF·dv'] as const
type Cue = (typeof CUES)[number]
function cueValues(ms: PhoneMeasure[]): { F: V3; U: V3; c: Record<Cue, number> } | null {
  const e = estimate(ms)
  if (!e) return null
  const r = resample(ms, FS)
  if (!r.gyro) return null
  const acc = r.acc as V3[]
  const gyr = r.gyro as V3[]
  const gm = meanV(acc)
  const U = unit(gm)
  const F = unit(e.forward as V3)
  const Lf = cross(U, F)
  const v = acc.map((a) => dot(a, U) - norm(gm))
  const dv = v.map((_, i) => (i > 0 && i < v.length - 1 ? ((v[i + 1] - v[i - 1]) * FS) / 2 : 0))
  const aF = acc.map((a) => dot(a, F))
  const aL = acc.map((a) => dot(a, Lf))
  const wU = gyr.map((w) => dot(w, U))
  const wF = gyr.map((w) => dot(w, F))
  const wL = gyr.map((w) => dot(w, Lf))
  const c: Record<Cue, number> = {
    'aF·dv': corr(aF, dv),
    'aF·v': corr(aF, v),
    'wL·v': corr(wL, v),
    'wL·dv': corr(wL, dv),
    'wU·wF': corr(wU, wF),
    'wU·aL': corr(wU, aL),
    'wF·v': corr(wF, v),
    'wF·dv': corr(wF, dv),
  }
  return { F, U, c }
}

// 外の走り出し：止まって 1 秒以上（加速度の大きさの振れ 5% 未満・角速度 0.1 rad/s 未満）→ 止まりの終わりから 2〜6 秒の窓で見る役が走っていると言う所。
// 止まりから積分した水平の速さ（＝いまの速さ）を、3〜4 秒の間のいまのスマホの座標に戻して平均した向きを前とする（走り出しで体の向きを変えても前になる）
function startForward(ms: PhoneMeasure[]): { t: number; F: V3; speed: number }[] {
  const out: { t: number; F: V3; speed: number }[] = []
  for (const ch of chunksOf(ms, 8)) {
    const r = resample(ch, FS)
    if (!r.gyro) continue
    const acc = r.acc as V3[]
    const gyr = r.gyro as V3[]
    const g0 = median(acc.map(norm))
    const H = FS / 2
    const still = acc.map((_, i) => {
      if (i < H || i + H >= acc.length) return false
      const m = acc.slice(i - H, i + H).map(norm)
      return Math.max(...m) - Math.min(...m) < 0.05 * g0 && mean(gyr.slice(i - H, i + H).map(norm)) < 0.1
    })
    for (let i = 0; i < still.length; i++) {
      if (!still[i]) continue
      let e = i
      while (e + 1 < still.length && still[e + 1]) e++
      const startI = i
      i = e
      if (e - startI < FS / 2) continue // 窓 1 秒 ＋ 0.5 秒
      if (e + 6 * FS >= acc.length) continue
      const te = r.t[e]
      const w = ch.filter((m) => m.t >= te + 2 && m.t < te + 6)
      const est = w.length > 100 ? estimate(w) : null
      if (!est || !isRunning(est, 140)) continue
      const gStill = meanV(acc.slice(startI, e + 1))
      const bias = meanV(gyr.slice(startI, e + 1))
      let Q: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
      const vel: V3 = [0, 0, 0]
      const U0 = unit(gStill)
      // 速さ（止まっていたときの座標）は、いまの速さそのもの（止まりから積分）。途中で体の向きを変えても、いまのスマホの座標に戻せば前になる。
      // 最後の 1 秒（3〜4 秒）の、いまのスマホの座標での水平の速さを平均する
      const tail: V3[] = []
      for (let k = e; k < e + 4 * FS; k++) {
        // そろえた加速度（止まっていたときのスマホの座標）＝ Q · a。重力（止まっていたときの値）を引いて積分
        const a = acc[k]
        const qa: V3 = [Q[0][0] * a[0] + Q[0][1] * a[1] + Q[0][2] * a[2], Q[1][0] * a[0] + Q[1][1] * a[1] + Q[1][2] * a[2], Q[2][0] * a[0] + Q[2][1] * a[1] + Q[2][2] * a[2]]
        for (let c = 0; c < 3; c++) vel[c] += (qa[c] - gStill[c]) / FS
        const wv = gyr[k]
        Q = mul(Q, rodrigues(sc([wv[0] - bias[0], wv[1] - bias[1], wv[2] - bias[2]], 1 / FS)))
        if (k >= e + 3 * FS) {
          const hv: V3 = [vel[0] - dot(vel, U0) * U0[0], vel[1] - dot(vel, U0) * U0[1], vel[2] - dot(vel, U0) * U0[2]]
          tail.push(appT(Q, hv)) // いまのスマホの座標（Qᵀ v）
        }
      }
      const h = meanV(tail)
      out.push({ t: te, F: unit(h), speed: norm(h) })
    }
  }
  return out
}

// 向きの言い方：その向きにいちばん近いスマホの軸
const axisName = (v: V3) => {
  const k = [0, 1, 2].reduce((b, i) => (Math.abs(v[i]) > Math.abs(v[b]) ? i : b), 0)
  return `${v[k] < 0 ? '−' : '+'}${'xyz'[k]}（${f(Math.abs(v[k]), 2)}）`
}

// 同じ時刻の名前の記録が2本ある（2026-10-19 15:12 の Huawei と iPhone）ので、道も合わせて区別する
const keyOf = (r: Rec) => `${r.name}|${r.path}|${r.kind}`

// ---- ⑨ 新しい読みのアプリ（2026-12-07 に直した toMeasure・axes.ts）に、同じ記録を流す ----
// 前の読みの記録から、ブラウザが出したはずの値（DeviceMotionEvent）を作る：前の toMeasure は gx = beta・gy = gamma・gz = alpha（rad/s に直した）、加速度はブラウザの値のまま
function browserEventOf(m: PhoneMeasure): MotionLike {
  const D = 180 / Math.PI
  return { accelerationIncludingGravity: { x: m.ax, y: m.ay, z: m.az }, rotationRate: m.gx === undefined ? null : { alpha: m.gz! * D, beta: m.gx * D, gamma: m.gy! * D } }
}
// アプリの道：ブラウザが出したはずの値を、いまの toMeasure に、そのブラウザの加速度の符号（axes.ts の webAccSign）で通す。ネイティブ・印のある記録はそのまま
function appMs(r: Rec): PhoneMeasure[] {
  if (r.marked || r.path === 'native') return r.ms
  // センサーランの記録は機種の欄がないので、axes.ts の legacySensorPath と同じく iOS のウェブとみる（推測）
  const sign = r.kind === 'sensor' ? -1 : webAccSign(r.ua)
  return r.ms.map((m) => toMeasure(browserEventOf(m), m.t, sign)!)
}
// Mac の道具の道：axes.ts の currentPhoneLog・currentSensorWaist で生の値をそろえてから読む
function toolMs(r: Rec): PhoneMeasure[] {
  if (r.kind === 'phone') {
    const L = currentPhoneLog({ rows: r.raw.rows, columns: r.raw.cols, device: { userAgent: r.raw.ua }, motion: r.raw.motion })
    return rowsToMs(L.rows, L.columns)
  }
  const S = currentSensorWaist({ waistRaw: r.raw.rows, waistRawCols: r.raw.cols, motion: r.raw.motion }, r.raw.events).sensors
  return rowsToMs(S.waistRaw ?? [], S.waistRawCols ?? [])
}
const maxDiff = (a: PhoneMeasure[], b: PhoneMeasure[]) => {
  if (a.length !== b.length) return Infinity
  let d = 0
  for (let i = 0; i < a.length; i++) {
    const p = a[i]
    const q = b[i]
    d = Math.max(d, Math.abs(p.t - q.t), Math.abs(p.ax - q.ax), Math.abs(p.ay - q.ay), Math.abs(p.az - q.az))
    if ((p.gx === undefined) !== (q.gx === undefined)) return Infinity
    if (p.gx !== undefined) d = Math.max(d, Math.abs(p.gx - q.gx!), Math.abs(p.gy! - q.gy!), Math.abs(p.gz! - q.gz!))
  }
  return d
}

// 腰スマホのモードのアプリ（PhoneRun）に、ふつうの走り・トレッドミル（GPS で止めない）として通し、1秒ごとの付け方の見立てと、決まった付け方の問題を出す
function mountReplay(ms: PhoneMeasure[], ua: string) {
  const run = new PhoneRun({ perfMs: ms[0].t * 1000, epochMs: 0 }, { userAgent: ua, intervalMs: null }, 'treadmill')
  let last: number | null = null
  for (const m of ms) {
    if (last !== null && m.t - last > 0.5) for (let u = last + 0.25; u < m.t; u += 0.25) run.tick(u)
    run.feed(m)
    last = m.t
    if (run.coach.state === 'ended') break
  }
  const L = run.rec.log
  const c = (n: string) => L.secondColumns.indexOf(n)
  const [ig, isw, ihf] = ['gravity', 'gyroSwing', 'gyroHf'].map(c)
  let n = 0
  let notWaist = 0
  let loose = 0
  let swing = 0 // ゆるいを先に見なかったとしたら腰以外になる秒（平均の加速度が手の線より下で、gyroSwing ≥ MOUNT.swingGyro）
  for (const r of L.seconds) {
    const g = r[ig]
    const sw = r[isw]
    const hf = r[ihf]
    if (typeof g !== 'number' || typeof sw !== 'number' || typeof hf !== 'number') continue
    n++
    const v = mountVerdict({ stepHz: 0, gravity: g, up: [0, 0, 1], gyroSwing: sw, gyroHf: hf })
    if (v === 'notWaist') notWaist++
    if (v === 'loose') loose++
    if (g < MOUNT.handGravity && sw >= MOUNT.swingGyro) swing++
  }
  const m = run.analyzer.mount
  return { n, notWaist, loose, swing, issue: m.issue, issueAt: m.issueAt === null ? null : m.issueAt - ms[0].t }
}

function newReading(
  allRecs: Rec[],
  fixed: Map<string, { brake: number[]; sw: number[]; nw: number; ag: number[]; side: number; wins: number }>,
  fixedAnkle: Map<string, number>,
  say: (s?: string) => void,
) {
  say('## ⑨ 新しい読みのアプリに、同じ記録を流す（2026-12-07 に直した sensor.ts の toMeasure・axes.ts）')
  say()
  say('- アプリの道：前の読みの記録から、ブラウザが出したはずの値を作り（前の toMeasure の逆：alpha ← gz・beta ← gx・gamma ← gy、加速度はそのまま）、いまの `toMeasure` に `webAccSign`（UA が iPhone・iPad なら −1）で通した。センサーランの記録は機種の欄がないので −1（axes.ts の legacySensorPath と同じ推測）。ネイティブ・印のある記録はそのまま')
  say('- Mac の道具の道：axes.ts の `currentPhoneLog`・`currentSensorWaist`（scripts/treadmill/replay.ts・labValues.ts・native/core.ts の replayOf・sim/no-chest-lib.ts が使う）で、記録の生の値をそろえた')
  say('- ⑥の「直す」は、角速度の並びだけ直して加速度は記録のまま。新しい読みは iOS のウェブで加速度の符号も逆にするので、加速度の符号に依存しないはずの値（brakingMs・gyroSwing・agree・窓の数）が同じかも、ここで確かめる')
  say()
  say('| 記録 | 道 | 2つの道の差（いちばん大きい値の差） | 窓（⑥ / 新） | brakingMs 真ん中（⑥の直す / 新） | gyroSwing 真ん中（⑥ / 新） | 1.5 以上（⑥ / 新） | 腰以外の見立ての窓（⑥ / 新） | side agree 真ん中（⑥ / 新） | side の窓（⑥ / 新） | 足首と同じ（⑤の直す / 新） |')
  say('|---|---|---|---|---|---|---|---|---|---|---|')
  const mismatch: string[] = []
  const newMs = new Map<string, PhoneMeasure[]>()
  for (const r of allRecs) {
    if (!r.ms.length) continue
    const a = appMs(r)
    const b = toolMs(r)
    const dd = maxDiff(a, b)
    if (!(dd < 1e-9)) mismatch.push(`${r.name}：2つの道の差 ${dd}`)
    newMs.set(keyOf(r), a)
    const fx = fixed.get(keyOf(r))
    const hasGyro = a.some((x) => x.gx !== undefined)
    if (!hasGyro) continue
    const wins = runWindows(a)
    if (wins.length < 5 && !fx) {
      say(`| ${r.name} | ${r.path}${r.marked ? '（印あり）' : ''} | ${dd.toExponential(1)} | – / ${wins.length} | – | – | – | – | – | – | – |`)
      continue
    }
    const brake: number[] = []
    const sw: number[] = []
    let nw = 0
    const ag: number[] = []
    let side = 0
    for (const w of wins) {
      const e = estimate(w)
      if (e && e.gyroLevel) brake.push(e.brakingMs)
      const mf = mountFeatures(w, e ? e.cadence / 60 : undefined)
      if (mf?.gyroSwing !== undefined) {
        sw.push(mf.gyroSwing)
        if (mountVerdict(mf) === 'notWaist') nw++
      }
      const prev = SIDE.minAgree
      SIDE.minAgree = 0
      try {
        const x = sideSteps(w)
        if (x) ag.push(x.agree)
      } finally {
        SIDE.minAgree = prev
      }
      if (sideSteps(w)) side++
    }
    let ank = NaN
    if (r.ankle && r.ankle.L.length >= 50 && r.ankle.R.length >= 50) {
      const x = sideVsAnkle(runWindows(a, PHONE.window), r.ankle, ID, 1)
      ank = x.n ? x.same / x.n : NaN
    }
    const s15 = (xs: number[]) => xs.filter((x) => x >= 1.5).length / xs.length
    if (fx) {
      const same = (p: number, q: number, tol = 1e-9) => (Number.isFinite(p) || Number.isFinite(q) ? Math.abs(p - q) <= tol : true)
      const checks: [string, boolean][] = [
        ['窓', fx.wins === wins.length],
        ['brakingMs', same(median(fx.brake), median(brake), 1e-6)],
        ['gyroSwing', same(median(fx.sw), median(sw), 1e-6)],
        ['1.5 以上', same(s15(fx.sw), s15(sw))],
        ['腰以外の窓', fx.nw === nw],
        ['agree', same(median(fx.ag), median(ag), 1e-6)],
        ['side の窓', fx.side === side],
      ]
      if (fixedAnkle.has(keyOf(r))) checks.push(['足首', same(fixedAnkle.get(keyOf(r))!, ank)])
      for (const [k, ok] of checks) if (!ok) mismatch.push(`${r.name}：${k}`)
    }
    say(
      `| ${r.name} | ${r.path}${r.marked ? '（印あり）' : ''} | ${dd.toExponential(1)} | ${fx?.wins ?? '–'} / ${wins.length} | ${fx ? f(median(fx.brake), 4) : '–'} / ${f(median(brake), 4)} | ${fx ? f(median(fx.sw), 3) : '–'} / ${f(median(sw), 3)} | ${fx ? pct(s15(fx.sw)) : '–'} / ${pct(s15(sw))} | ${fx?.nw ?? '–'} / ${nw} | ${fx ? f(median(fx.ag)) : '–'} / ${f(median(ag))} | ${fx?.side ?? '–'} / ${side} | ${fixedAnkle.has(keyOf(r)) ? pct(fixedAnkle.get(keyOf(r))!, 1) : '–'} / ${pct(ank, 1)} |`,
    )
  }
  say()
  say(mismatch.length ? `合わなかったもの：${mismatch.join('、')}` : '2つの道の値は同じ（差 1e-9 未満）で、⑤⑥の「直す」側の数（窓・brakingMs・gyroSwing・1.5 以上・腰以外の窓・agree・side の窓・足首との一致）はどの記録でも同じだった（真ん中は 1e-6 以内）。')
  say()
  expect(mismatch).toEqual([])

  // 付け方の確認の「腰以外」
  say('### 付け方の確認の「腰以外」が何回出るか（線は変えていない：MOUNT.swingGyro ' + MOUNT.swingGyro + '・looseGyroHf ' + MOUNT.looseGyroHf + '・handGravity ' + MOUNT.handGravity + '）')
  say()
  say('腰スマホのモードのアプリ（PhoneRun）に、ふつうの走り・トレッドミル扱い（GPS の速さで止めない）で、記録の全部の値を通した。1秒ごとの見立て（mountVerdict。ゆるいを腰以外より先に見る）と、走りの中で決まった付け方の問題（MountCheck：直近 ' + MOUNT.window + ' 秒の ' + MOUNT.share * 100 + '% 以上。決まると声をかけ、その走りの判定を止める）を、前の読み（記録のまま）と新しい読みで数えた。')
  say('「ゆるいを先に見なければ」は、1秒ごとの gyroSwing ≥ ' + MOUNT.swingGyro + '（平均の加速度が手の線より下）の秒。いまのアプリでは使わない数（線の扱いを決める材料）。')
  say('センサーランの記録（rfc-sensor-…）では、アプリは付け方の確認をしない。腰スマホのモードで同じ値が来たとしたら、の数。')
  say('2026-12-02 19:33・19:35（device.sim、シミュレータの作りもの）は数えていない。')
  say()
  say('| 記録 | 道 | 見立ての秒 | 腰以外の秒（前 → 新） | ゆるいの秒（前 → 新） | ゆるいを先に見なければ腰以外の秒（前 → 新） | 決まった問題（前 → 新） |')
  say('|---|---|---|---|---|---|---|')
  let totNew = 0
  let totIssues = 0
  for (const r of allRecs) {
    if (!r.ms.length || !r.ms.some((x) => x.gx !== undefined)) continue
    const before = mountReplay(r.ms, r.ua)
    const after = mountReplay(newMs.get(keyOf(r))!, r.ua)
    const issue = (x: ReturnType<typeof mountReplay>) => (x.issue ? `${x.issue}（${f(x.issueAt!, 0)} 秒）` : 'なし')
    totNew += after.notWaist
    if (after.issue === 'notWaist') totIssues++
    say(`| ${r.name} | ${r.path}${r.kind === 'sensor' ? '（センサーラン）' : ''} | ${after.n} | ${before.notWaist} → ${after.notWaist} | ${before.loose} → ${after.loose} | ${before.swing}（${pct(before.n ? before.swing / before.n : NaN)}）→ ${after.swing}（${pct(after.n ? after.swing / after.n : NaN)}） | ${issue(before)} → ${issue(after)} |`)
  }
  say()
  say(`新しい読みで、1秒ごとに「腰以外」と見立てた秒は全部で ${totNew}、走りの中で「腰以外」と決まった記録は ${totIssues} 本。`)
  say()
}

it('角速度の並びとスマホの向き', () => {
  const L: string[] = []
  const say = (s = '') => L.push(s)
  say('# 腰のスマホの角速度の並びと、横向きのスマホの向き（確かめ）')
  say()
  say('`sim/phone-axes.sim.ts` が書き出したもの。手で直さない。①〜⑧は前の読み（2026-12-07 より前のアプリ。記録に印 motion がない）で書いた記録を見たもの。この結果からアプリの読み方を直し（sensor.ts の toMeasure・axes.ts）、⑨で同じ記録を新しい読みで流した。')
  say()

  // ① 一次情報と、アプリの読み方を合わせると
  say('## ① 一次情報')
  say()
  for (const s of SOURCES) say(s)
  say()
  // toMeasure に「WebKit・Chromium の読み方」（alpha = ωx、beta = ωy、gamma = ωz）で角速度を入れると
  const DEG = 180 / Math.PI
  const w: V3 = [0.1, 0.2, 0.3]
  const m = toMeasure({ accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 }, rotationRate: { alpha: w[0] * DEG, beta: w[1] * DEG, gamma: w[2] * DEG } }, 0)!
  const got: V3 = [m.gx!, m.gy!, m.gz!]
  // 前の読み（2026-12-07 より前の toMeasure：gx = beta、gy = gamma、gz = alpha）。印のない記録はこの読みで書かれている
  const old: V3 = [w[1], w[2], w[0]]
  say(`前のアプリ（2026-12-07 より前）の \`toMeasure\` は gx = beta・gy = gamma・gz = alpha と読んでいたので、実装の決まり（alpha = ωx・beta = ωy・gamma = ωz）で ω = (0.1, 0.2, 0.3) rad/s が来ると、記録の gx・gy・gz = (${old.map((x) => f(x, 2)).join(', ')})。`)
  say(`→ 印のない記録の gx は ωy、gy は ωz、gz は ωx（主張と同じ並び）。この表の「主張」は x ← gz、y ← gx、z ← gy。ネイティブの道は並びそのまま（x ← gx …）。`)
  say(`いまの \`toMeasure\` に同じ値を入れると gx・gy・gz = (${got.map((x) => f(x, 2)).join(', ')})（並びそのまま。⑨）。`)
  expect(got.map((x) => Math.round(x * 10) / 10)).toEqual([0.1, 0.2, 0.3])
  say()

  const { recs: allRecs, skipped } = loadRecs()
  // ①〜⑧は前の読みの記録だけ（印のある記録は、もう並びが直っている）
  const recs = allRecs.filter((r) => !r.marked)
  if (allRecs.length > recs.length) say(`印（motion.axes ≥ ${MOTION_AXES}）のある新しい読みの記録 ${allRecs.length - recs.length} 本は、①〜⑧では使わず ⑨だけで使う。`)
  say(`記録：${recs.length} 本（${RUNS}）。使わなかったもの：${skipped.join('・') || 'なし'}`)
  say()
  say('| 記録 | 道 | 機種（UA の一部） | 秒 | 角速度あり |')
  say('|---|---|---|---|---|')
  for (const r of recs) {
    const dur = r.ms.length ? r.ms[r.ms.length - 1].t - r.ms[0].t : 0
    say(`| ${r.name} | ${r.path} | ${(r.ua.match(/Android[^;)]*|iPhone OS [\d_]+|Bluefy\/[\d.]+|CriOS\/[\d.]+|RunFormCoachApp\/[\d.]+/g) ?? [r.ua]).join(' ')} | ${dur.toFixed(0)} | ${r.ms.filter((x) => x.gx !== undefined).length ? 'あり' : 'なし'} |`)
  }
  say()

  // ②③④ 記録で並びを当てる
  say('## ②③④ 記録で並びを当てる（48 通り：並び6 × 符号8）')
  say()
  say('A：止まっている・ゆっくり動かす間（加速度の大きさが 1g から 6% 以内が ±0.14 秒続き、ならした角速度が 0.2 rad/s 以上）の dĝ/dt = −ω × ĝ の R²。')
  say('B：止まった2つの時点（加速度の大きさの振れ 4% 未満・角速度 0.08 rad/s 未満が 0.3 秒以上）の重力の向き（10° 以上・10 秒以内に変わったもの）を、間の角速度を積み重ねて当てたずれ（度、真ん中）。')
  say('「1番」は 48 通りのうちいちばん合った並び。A は値が大きいほど、B は小さいほど合う。点・組が少ない記録は当てにならない。')
  say()
  say('| 記録 | 道 | A 点 | A 1番 | A R²（1番 / 2番） | A R² そのまま | A R² 主張 | B 組 | B 回った角（度） | B 1番 | B ずれ（1番 / 2番） | B そのまま | B 主張 | B 主張の勝ち |')
  say('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  const verdict: { name: string; path: Path; aBest?: Map3; bBest?: Map3; aOk: boolean; bOk: boolean }[] = []
  for (const r of recs) {
    if (!r.ms.some((x) => x.gx !== undefined)) continue
    const A = fitDeriv(r.ms)
    const B = fitStatic(r.ms)
    const aOk = A.n >= 50
    const bOk = B.n >= 3
    verdict.push({ name: r.name, path: r.path, aBest: aOk ? A.best.m : undefined, bBest: bOk ? B.best.m : undefined, aOk, bOk })
    say(
      `| ${r.name} | ${r.path} | ${A.n} | ${A.n ? label(A.best.m) : '–'} | ${f(A.best.r2)} / ${f(A.second.r2)} | ${f(A.id)} | ${f(A.claim)} | ${B.n} | ${f(B.turn, 0)} | ${B.n ? label(B.best.m) : '–'} | ${f(B.best.e, 1)} / ${f(B.second.e, 1)} | ${f(B.id, 1)} | ${f(B.claim, 1)} | ${B.n ? `${B.claimWins}/${B.n}` : '–'} |`,
    )
  }
  say()
  // 点が少ない記録（とくにネイティブの2本）のために、加速度の大きさの幅をゆるめた A（1g から 15% 以内）も出す。ゆるめると、動かしている間の加速度が混ざるので R² は下がる
  say('A をゆるめたもの（加速度の大きさが 1g から 15% 以内）：')
  say()
  say('| 記録 | 道 | 点 | 1番 | R²（1番 / 2番） | そのまま | 主張 |')
  say('|---|---|---|---|---|---|---|')
  for (const r of recs) {
    if (!r.ms.some((x) => x.gx !== undefined)) continue
    const A = fitDeriv(r.ms, 0.15)
    if (!A.n) continue
    say(`| ${r.name} | ${r.path} | ${A.n} | ${label(A.best.m)} | ${f(A.best.r2)} / ${f(A.second.r2)} | ${f(A.id)} | ${f(A.claim)} |`)
  }
  say()
  const tally = (path: Path, which: 'a' | 'b', m: Map3) =>
    verdict.filter((v) => v.path === path && (which === 'a' ? v.aOk : v.bOk) && isSame((which === 'a' ? v.aBest : v.bBest)!, m)).length
  const cnt = (path: Path, which: 'a' | 'b') => verdict.filter((v) => v.path === path && (which === 'a' ? v.aOk : v.bOk)).length
  for (const p of ['ios-web', 'android-web', 'native'] as Path[]) {
    const exp = truthMap(p)
    say(`- ${p}：一次情報からの見込みは「${label(exp)}」。A で1番がそれだった記録 ${tally(p, 'a', exp)}/${cnt(p, 'a')}、B で ${tally(p, 'b', exp)}/${cnt(p, 'b')}（点 50 以上・組 3 以上の記録だけ数えた）`)
  }
  say()

  // ⑤ 足首
  say('## ⑤ 足首のセンサーと、side.ts の左右（並びを直す前・後）')
  say()
  say('足首の接地はアプリの sensor/contact.ts の StepDetector（すねのジャイロ。RBDS の床反力で合わせた見つけ方）で出し、センサーの時計は届いた時刻との差の下側 5%（60 秒ごと）でスマホの時計に直した。side.ts の接地の真ん中が、どちらの足首の接地の中にあるかを正解にした（両方・どちらでもない歩は数えない）。')
  say('side.ts の左右は「右の接地の真ん中から左の接地の真ん中までは、上から見て左回り（上の軸で正）」（RBDS の仮想実験から）。上は加速度の平均の向きなので、加速度の符号が逆の道（iOS のウェブ）では左右の名前が入れ替わる。')
  say('SIDE.minAgree は 0 にして、すべての窓を出した（アプリは 0.8 未満の窓を出さない）。agree は1歩ずつの回りの向きが交互の並びと合った割合（真ん中）。')
  say()
  say('| 記録 | 足首の接地（左 / 右） | 角速度 | 加速度の向き | 歩（数えた / 数えない） | 足首と同じ | agree（真ん中） |')
  say('|---|---|---|---|---|---|---|')
  const ankleRows: { name: string; cur: number; fixW3c: number }[] = []
  const fixedAnkle = new Map<string, number>() // ⑨で比べる：並びを直し、加速度を W3C の向きにしたときの足首との一致
  for (const r of recs) {
    if (!r.ankle || r.ankle.L.length < 50 || r.ankle.R.length < 50) continue
    const wins = runWindows(r.ms, PHONE.window)
    const cases: [string, Map3, 1 | -1][] = [
      ['記録のまま', ID, 1],
      ['記録のまま', ID, -1],
      ['主張で直す', CLAIM, 1],
      ['主張で直す', CLAIM, -1],
    ]
    const res: Record<string, number> = {}
    for (const [nm, mp, s] of cases) {
      const x = sideVsAnkle(wins, r.ankle, mp, s)
      const acc = s === 1 ? '記録のまま' : '符号を逆に（W3C の向き）'
      res[`${nm}${s}`] = x.n ? x.same / x.n : NaN
      say(`| ${r.name} | ${r.ankle.L.length} / ${r.ankle.R.length} | ${nm} | ${acc} | ${x.n} / ${x.none} | ${pct(x.n ? x.same / x.n : NaN, 1)} | ${f(x.agree)} |`)
    }
    ankleRows.push({ name: r.name, cur: res['記録のまま1'], fixW3c: res['主張で直す-1'] })
    fixedAnkle.set(keyOf(r), res['主張で直す-1'])
  }
  say()
  say('読み方：並びが正しく、加速度の向きも W3C にそろえたときに 100% 近く、左右の名前だけ逆なら 0% 近く、並びが違って骨盤のひねりを見ていなければ 50% 前後になるはず。')
  say()

  // ⑥ 依存する計算と、直したときの差
  say('## ⑥ 並びに依存するアプリの計算と、直したときの差（走っている窓：4 秒・2 秒ごと）')
  say()
  say('- 依存しない：加速度だけの計算（ピッチ・上下動・有効接地時間・沈み込み・付け方の「平均の加速度」・センサーランの腰の傾き LeanDetector・waistGait・hipSink）、mount.ts の gyroHf（3軸の和なので並びを入れ替えても同じ。符号も2乗で消える）、角速度の大きさ')
  say('- 依存する：signal.ts の levelled（ジャイロで向きを直したブレーキ brakingMs と gyroLevel）、side.ts（上下の軸まわり ω·上 で左右を見分ける）、mount.ts の gyroSwing（上に直交する成分）→ mountVerdict の「腰以外」')
  say('- 直す形：ウェブの記録は主張の並び（x ← gz、y ← gx、z ← gy）、ネイティブの記録はそのまま。加速度は記録のまま（アプリと同じ）')
  say()
  say('| 記録 | 道 | 窓 | brakingMs 真ん中（いま → 直す） | 差の大きさ 真ん中 / 上から1割（m/s） | brakingFixed 真ん中 | gyroSwing 真ん中（いま → 直す） | 1.5 以上（いま → 直す） | 腰以外の見立て（いま → 直す） | side agree 真ん中（いま → 直す） | side の窓が出た割合（いま → 直す） |')
  say('|---|---|---|---|---|---|---|---|---|---|---|')
  const effects: { name: string; dBrake: number; relBrake: number }[] = []
  const fixed = new Map<string, { brake: number[]; sw: number[]; nw: number; ag: number[]; side: number; wins: number }>() // ⑨で比べる「直す」側の値
  for (const r of recs) {
    if (!r.ms.some((x) => x.gx !== undefined)) continue
    const wins = runWindows(r.ms)
    if (wins.length < 5) continue
    const fm = truthMap(r.path)
    const bc: number[] = []
    const bf: number[] = []
    const bfix: number[] = []
    const sw0: number[] = []
    const sw1: number[] = []
    let nw0 = 0
    let nw1 = 0
    const ag0: number[] = []
    const ag1: number[] = []
    let s0 = 0
    let s1 = 0
    for (const w of wins) {
      const wf = fixMs(w, fm)
      const e0 = estimate(w)
      const e1 = estimate(wf)
      if (e0 && e1 && e0.gyroLevel && e1.gyroLevel) {
        bc.push(e0.brakingMs)
        bf.push(e1.brakingMs)
        bfix.push(e0.brakingFixed)
      }
      const m0 = mountFeatures(w, e0 ? e0.cadence / 60 : undefined)
      const m1 = mountFeatures(wf, e1 ? e1.cadence / 60 : undefined)
      if (m0?.gyroSwing !== undefined && m1?.gyroSwing !== undefined) {
        sw0.push(m0.gyroSwing)
        sw1.push(m1.gyroSwing)
        // gyroHf を越えない（ゆるいでない）ときに gyroSwing で腰以外になるか。ゆるいを先に見るので、いまの線ではほとんど届かない
        if (mountVerdict(m0) === 'notWaist') nw0++
        if (mountVerdict(m1) === 'notWaist') nw1++
      }
      const prev = SIDE.minAgree
      SIDE.minAgree = 0
      try {
        const a0 = sideSteps(w)
        const a1 = sideSteps(wf)
        if (a0) ag0.push(a0.agree)
        if (a1) ag1.push(a1.agree)
      } finally {
        SIDE.minAgree = prev
      }
      if (sideSteps(w)) s0++
      if (sideSteps(wf)) s1++
    }
    const d = bc.map((x, i) => Math.abs(bf[i] - x))
    if (isSame(fm, ID)) continue
    effects.push({ name: r.name, dBrake: median(d), relBrake: median(bc.map((x, i) => Math.abs(bf[i] - x) / x)) })
    fixed.set(keyOf(r), { brake: bf, sw: sw1, nw: nw1, ag: ag1, side: s1, wins: wins.length })
    say(
      `| ${r.name} | ${r.path} | ${wins.length} | ${f(median(bc), 3)} → ${f(median(bf), 3)} | ${f(median(d), 3)} / ${f(quant(d, 0.9), 3)} | ${f(median(bfix), 3)} | ${f(median(sw0))} → ${f(median(sw1))} | ${pct(sw0.filter((x) => x >= 1.5).length / sw0.length)} → ${pct(sw1.filter((x) => x >= 1.5).length / sw1.length)} | ${nw0} → ${nw1} | ${f(median(ag0))} → ${f(median(ag1))} | ${pct(s0 / wins.length)} → ${pct(s1 / wins.length)} |`,
    )
  }
  say()
  say('ネイティブの記録は走っている窓がない（2026-12-02 の 13 秒・3 秒の2本だけ）ので、この表にない。')
  say()
  // side.ts の agree を、6通りの並び（符号は agree に効かない：上の軸の符号を変えると全部の歩の向きが逆になるだけ）で
  say('side.ts の agree（真ん中）を、並び6通りで（記録の値のどれを本当の x・y・z とするか。符号は agree を変えない）。骨盤のひねり（上の軸まわり）は1歩ごとに向きが入れ替わるので、本当の上の軸を見ていれば 1 に近く、前後の傾き（左右の軸まわり、1歩ごとに同じ向き）を見ていれば 0.5 近くになるはず。')
  say('左右の傾き（前後の軸まわり）も1歩ごとに入れ替わるので、agree だけでは「上」と「前後」の取り違えは見分けられない。')
  say()
  say(`| 記録 | 道 | 窓 | ${PERMS.map((p) => `x←${AX[p[0]]}, y←${AX[p[1]]}, z←${AX[p[2]]}`).join(' | ')} |`)
  say(`|---|---|---|${PERMS.map(() => '---').join('|')}|`)
  for (const r of recs) {
    if (!r.ms.some((x) => x.gx !== undefined)) continue
    const wins = runWindows(r.ms, PHONE.window)
    if (wins.length < 5) continue
    const prev = SIDE.minAgree
    SIDE.minAgree = 0
    try {
      const cells = PERMS.map((p) => {
        const ag = wins.map((w) => sideSteps(fixMs(w, { p, s: [1, 1, 1] }))?.agree).filter((x): x is number => x !== undefined)
        return f(median(ag))
      })
      say(`| ${r.name} | ${r.path} | ${wins.length} | ${cells.join(' | ')} |`)
    } finally {
      SIDE.minAgree = prev
    }
  }
  say()

  // ⑦ 向き
  say('## ⑦ 横向きのスマホの向き')
  say()
  say('### 上の端を左と決めたとき、画面の向きは重力で決まるか（式）')
  say()
  say('スマホの座標（Apple・W3C とも）：x＝画面の右、y＝上の端、z＝画面から外（右手系、z = x × y）。体：前 F・左 L・上 U（F × L = U）。')
  say('上の端を左（y = L）、横向き（x が上か下）にすると、z = x × y：x = U なら z = U × L = −F（画面は体の側）、x = −U なら z = F（画面は外）。')
  say('→ **W3C の向きの加速度（止まっていると上向き）で ax > 0 なら画面は体の側、ax < 0 なら外**。iOS のウェブ（Safari・Bluefy）の加速度は符号がそろって逆なので、記録の ax で見ると逆になる（ax < 0 なら体の側）。ネイティブのアプリは W3C の向き。')
  say()
  // 仮想のスマホで式を確かめる（RBDS の1人。前・ASIS の真ん中）
  const FRONT: Place = { w: { 'R.ASIS': 0.5, 'L.ASIS': 0.5 } }
  const BACKP: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } }
  // 付け方 M：スマホの座標 → 体の座標（列がスマホの x・y・z の体での向き）
  const MOUNTS: { key: string; name: string; M: Mat; top: 'L' | 'R'; screen: 'out' | 'in' }[] = [
    { key: 'Lout', name: '上の端が左・画面が外', M: rotY(90), top: 'L', screen: 'out' },
    { key: 'Lin', name: '上の端が左・画面が体の側', M: rotY(-90), top: 'L', screen: 'in' },
    { key: 'Rout', name: '上の端が右・画面が外', M: [[0, 0, 1], [0, -1, 0], [1, 0, 0]], top: 'R', screen: 'out' },
    { key: 'Rin', name: '上の端が右・画面が体の側', M: [[0, 0, -1], [0, -1, 0], [-1, 0, 0]], top: 'R', screen: 'in' },
  ]
  const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
  const ids = RBDS && existsSync(RBDS) ? [...new Set(readdirSync(RBDS).filter((x) => /^RBDS\d{3}runT\d\dmarkers\.txt$/.test(x)).map((x) => x.slice(0, 7)))].sort() : []
  if (!ids.length) say('（RBDS_DIR がないので、仮想のスマホでの確かめは飛ばした）')
  const rule: Partial<Record<Cue | 'c1', number>> = {}
  if (ids.length) {
    // 式の確かめ
    const sm0 = smoothRun(loadPelvisRun(RBDS!, ids[0], '35'), 15)
    say('| 付け方（仮想のスマホ、RBDS の1人・秒速3.5m・ASIS の真ん中） | スマホの y の体での向き | 走っている間の平均の ax（W3C の向き） | 式で決めた画面の向き | 本当 |')
    say('|---|---|---|---|---|')
    for (const mt of MOUNTS) {
      const v = virtualPhone(sm0, FRONT, mt.M, { ...NOISE, seed: 1 })
      const ax = mean(v.ms.map((x) => x.ax))
      const ydir = mean(v.ms.map((_, i) => dot(cross(v.up[i] as V3, v.fwd[i] as V3), [0, 1, 0])))
      const guess = ax > 0 ? 'in' : 'out'
      say(`| ${mt.name} | ${ydir > 0 ? '左' : '右'}（L·y = ${f(ydir)}） | ${f(ax)} | ${mt.top === 'L' ? (guess === 'in' ? '体の側' : '外') : '（上の端が右なので式の外）'} | ${mt.screen === 'in' ? '体の側' : '外'} |`)
      if (mt.top === 'L') expect(guess).toBe(mt.screen)
    }
    say()

    // 前後の向きの候補を、仮想のスマホで
    say('### 前後の向き（＝上の端の左右）を走りの動きから決める候補：研究データ RBDS の仮想のスマホ（向きの正解あり）')
    say()
    say('窓 4 秒（重ねない）。F は見る役（signal.ts の estimate）の forward。候補の値は F を基準にした相関で、F の前後を取り違えると符号が変わるもの：')
    say('aF·dv・aF·v（前後の加速度と、上下の加速度の変化・上下の加速度。c1 は見る役そのものの決め方で、aF·dv に近い）、wL·v・wL·dv（左右の軸まわり＝骨盤の前後の傾きの角速度と、上下の加速度・その変化）、wU·wF（ひねりと、前後の軸まわり＝左右の傾き）、wU·aL（ひねりと左右の加速度）、wF·v・wF·dv。')
    say('一致：窓ごとに「値の符号 × 本当の前後の符号」が、全部の窓で多いほうの符号と同じだった割合（＝その符号を決まりにしたときの窓の当たり）。1本（約 30 秒）ごとは窓の多数決。')
    say('決まりの符号は同じ RBDS で決めた（1ビットだけなので当てはめすぎは小さいが、別のデータでは確かめていない）。')
    say()
    type Row = { place: string; speed: string; c1: boolean; vals: Record<Cue, number>; truth: number; run: string }
    const rows: Row[] = []
    const speeds = ['25', '35', '45']
    for (const id of ids)
      for (const sp of speeds) {
        let sm
        try {
          sm = smoothRun(loadPelvisRun(RBDS!, id, sp), 15)
        } catch {
          continue
        }
        for (const [pn, place] of [['前', FRONT], ['後ろ', BACKP]] as const) {
          const v = virtualPhone(sm, place, pn === '前' ? MOUNTS[0].M : MOUNTS[1].M, { ...NOISE, seed: Number(id.slice(4)) * 7 + speeds.indexOf(sp) })
          const T = v.ms[v.ms.length - 1].t
          for (let t0 = v.ms[0].t; t0 + PHONE.window <= T; t0 += PHONE.window) {
            const idx = v.ms.map((x, i) => [x, i] as const).filter(([x]) => x.t >= t0 && x.t < t0 + PHONE.window)
            const w = idx.map(([x]) => x)
            const cv = cueValues(w)
            if (!cv) continue
            const fTrue = unit(meanV(idx.map(([, i]) => v.fwd[i] as V3)))
            const truth = Math.sign(dot(cv.F, fTrue))
            rows.push({ place: pn, speed: sp, c1: truth > 0, vals: cv.c, truth, run: `${id}-${sp}-${pn}` })
          }
        }
      }
    for (const pn of ['前', '後ろ']) {
      const rs = rows.filter((r) => r.place === pn)
      const runs = [...new Set(rs.map((r) => r.run))]
      say(`#### ${pn}（${pn === '前' ? '左右の ASIS の真ん中、上の端が左・画面が外' : '左右の PSIS の真ん中、上の端が左・画面が体の側'}）：${runs.length} 本・${rs.length} 窓`)
      say()
      say('| 候補 | 決まりの符号 | 窓の一致 | 1本ごとの一致 | 秒速 2.5 / 3.5 / 4.5 の窓の一致 | |値| の真ん中 |')
      say('|---|---|---|---|---|---|')
      const c1w = rs.filter((r) => r.c1).length / rs.length
      const c1r = runs.filter((u) => {
        const x = rs.filter((r) => r.run === u)
        return x.filter((r) => r.c1).length > x.length / 2
      }).length / runs.length
      say(`| c1（見る役の forward そのまま） | – | ${pct(c1w, 1)} | ${pct(c1r, 1)} | ${speeds.map((s) => pct(rs.filter((r) => r.speed === s && r.c1).length / rs.filter((r) => r.speed === s).length, 0)).join(' / ')} | – |`)
      if (pn === '前') rule.c1 = 1
      for (const c of CUES) {
        const sv = rs.map((r) => Math.sign(r.vals[c] * r.truth))
        const sgn = sv.filter((x) => x > 0).length >= sv.length / 2 ? 1 : -1
        if (pn === '前') rule[c] = sgn
        const ok = (r: Row) => Math.sign(r.vals[c] * r.truth) === sgn
        const runOk = runs.filter((u) => {
          const x = rs.filter((r) => r.run === u)
          return x.filter(ok).length > x.length / 2
        }).length
        say(`| ${c} | ${sgn > 0 ? '+' : '−'} | ${pct(rs.filter(ok).length / rs.length, 1)} | ${pct(runOk / runs.length, 1)} | ${speeds.map((s) => pct(rs.filter((r) => r.speed === s && ok(r)).length / rs.filter((r) => r.speed === s).length, 0)).join(' / ')} | ${f(median(rs.map((r) => Math.abs(r.vals[c]))))} |`)
      }
      say()
    }
  }

  // 過去の記録に当てる（並びを直し、加速度を W3C の向きにそろえて）
  say('### 過去の記録に当てる（並びを直し、加速度を W3C の向きにそろえた値。向きの正解はない）')
  say()
  say('窓 4 秒・2 秒ごと（走っている窓）。決まりの符号は上の RBDS（前）のもの。「前は」：各候補が多数決で選んだ前の向きに近いスマホの軸（いちばん大きい成分）。「窓の一致」：その候補の窓ごとの決めが、その記録の多数決と同じだった割合。')
  say('上と左：上は加速度の平均、左 = 上 × 前（c1 の前で）。上の端（スマホの y）が左なら L·y > 0。')
  say()
  say('| 記録 | 道 | 窓 | 上は | c1 の前は | c1 の左は | 候補ごとの前（窓の一致） | c1 と同じ向きを選んだ候補 |')
  say('|---|---|---|---|---|---|---|---|')
  const recCue: { name: string; c1F: V3 | null; U: V3 | null }[] = []
  for (const r of recs) {
    if (!r.ms.some((x) => x.gx !== undefined) || !Object.keys(rule).length) continue
    const wins = runWindows(fixMs(r.ms, truthMap(r.path), r.accSign))
    if (wins.length < 5) continue
    const cvs = wins.map(cueValues).filter((x): x is NonNullable<typeof x> => !!x)
    const U = unit(meanV(cvs.map((x) => x.U)))
    // c1 の前を1つにそろえる（窓ごとの F の多数決：最初の窓の F に近い向きを正に）
    const F0 = cvs[0].F
    const c1F = unit(meanV(cvs.map((x) => (dot(x.F, F0) >= 0 ? x.F : sc(x.F, -1)))))
    const c1votes = cvs.map((x) => Math.sign(dot(x.F, c1F)))
    const c1dir = Math.sign(c1votes.reduce((a, b) => a + b, 0)) || 1
    const c1Fwd = sc(c1F, c1dir)
    const c1agree = c1votes.filter((s) => s === c1dir).length / c1votes.length
    const parts: string[] = []
    let same = 0
    let used = 0
    for (const c of CUES) {
      // 窓ごとの前：F × sign(値 × 決まり)。それを c1F の向きで数える
      const votes = cvs.map((x) => Math.sign(x.c[c] * rule[c]!) * Math.sign(dot(x.F, c1F)))
      const dir = Math.sign(votes.reduce((a, b) => a + b, 0)) || 1
      const ag = votes.filter((s) => s === dir).length / votes.length
      parts.push(`${c} ${dir === c1dir ? '同' : '逆'}（${pct(ag)}）`)
      used++
      if (dir === c1dir) same++
    }
    const Lv = cross(U, c1Fwd)
    recCue.push({ name: r.name, c1F: c1Fwd, U })
    say(`| ${r.name} | ${r.path} | ${cvs.length} | ${axisName(U)} | ${axisName(c1Fwd)}（窓の一致 ${pct(c1agree)}） | ${axisName(Lv)} | ${parts.join('・')} | ${same}/${used} |`)
  }
  say()
  say('### 外の走り出しの加速（正解の候補）')
  say()
  say('止まって 1.5 秒以上（1 秒の窓で加速度の大きさの振れ 5% 未満・角速度 0.1 rad/s 未満）のあと、止まりの終わりから 2〜6 秒の窓で見る役が走っていると言った所。止まりから積分した水平の速さ（止まっていたときの重力を基準に、角速度で向きを追う。並びは直し、加速度は W3C の向き）は、いまの速さそのものなので、3〜4 秒の間の「いまのスマホの座標」に戻して平均した向きを前とする（走り出しで体の向きを変えても、走っている向きになる）。')
  say('速さの大きさが走り出しの 4 秒として自然（約 1.5〜4 m/s）で、外の GPS の速さと近ければ当てにできる。トレッドミルではベルトの上で走り出すので、体は前へ進まない（大きさが小さい）。')
  say()
  say('| 記録 | 道 | 止まりの終わり（秒） | 3〜4 秒の水平の速さ（m/s） | GPS の速さ（その 4〜10 秒後の真ん中、m/s） | 前は | c1 の前との角（度） | 当てにできるか |')
  say('|---|---|---|---|---|---|---|---|')
  let nStart = 0
  let nOk = 0
  for (const r of recs) {
    if (!r.ms.some((x) => x.gx !== undefined)) continue
    const st = startForward(fixMs(r.ms, truthMap(r.path), r.accSign))
    const rc = recCue.find((x) => x.name === r.name)
    for (const s of st) {
      nStart++
      const gs = (r.gps ?? []).filter((g) => g.t >= s.t + 4 && g.t <= s.t + 10 && g.speed !== null).map((g) => g.speed!)
      const gv = gs.length ? median(gs) : NaN
      // 当てにできる：GPS があり、速さの大きさが GPS の ±30% に入り、1 m/s 以上
      const ok = Number.isFinite(gv) && s.speed >= 1 && Math.abs(s.speed - gv) <= 0.3 * gv
      if (ok) nOk++
      say(`| ${r.name} | ${r.path} | ${f(s.t, 1)} | ${f(s.speed)} | ${gs.length ? f(gv) : '–'} | ${axisName(s.F)} | ${rc?.c1F ? f(angDeg(s.F, rc.c1F), 0) : '–'} | ${ok ? 'はい' : 'いいえ'} |`)
    }
  }
  if (!nStart) say('| （見つからない） | | | | | | | |')
  say()
  say(`当てにできる走り出し（GPS があり、速さの大きさが GPS の ±30% に入り、1 m/s 以上）：${nOk}/${nStart}。前の向きは c1 とも、走り出しどうしでもそろわない。走り出しは歩いてから走る・止まりの見つけ方がゆるいなど、ここでは正解に使えない。`)
  say()
  say('### 次の「上の端を左」の走りで当てる決め方（先に固定する）')
  say()
  say('1. 加速度は W3C の向きにそろえる（iOS のウェブは −1 をかける。ネイティブのアプリはそのまま）。角速度はウェブなら x ← gz・y ← gx・z ← gy、ネイティブはそのまま')
  say('2. 走っている窓（4 秒・2 秒ごと、見る役が走っていると言う窓）ごとに、上 U＝加速度の平均、前 F＝見る役の forward（c1）、左 L＝U × F。窓ごとに「上の端が左」＝ L·y > 0')
  say('3. 記録の答えは窓の多数決。当たりとするのは、多数決が「左」で、かつ窓の 90% 以上が「左」のとき。あわせて、wU·wF（決まりの符号 +）と aF·v（+）が c1 と同じ向きを選ぶか、F がスマホの ±z に近い（ポーチの中で画面が体に沿う）かも見る')
  say('4. 画面の向き：上の端が左で、W3C の向きの ax < 0 なら画面は前（前のポーチなら外向き）、ax > 0 なら後ろ（体の側）。本人に、走る前に画面が外か体の側かを覚えてもらい、当てる')
  say('5. 外れたら（「右」と出た・90% に届かない）、c1 の決め方が本人の実機では当てにならないとみる。過去の記録の「上の端は左」（上の「過去の記録に当てる」の表）も取り消す')
  say()

  // ⑧ 前後の符号に依存する計算
  say('## ⑧ 上の端の左右（＝前後の符号）で結果が変わるアプリの計算')
  say()
  say('アプリは付け方の向きを知らず、上は重力、前後の軸は揺れの強さ、前後の符号は c1（aF·dv の決まり）で毎窓決めている。上の端が左でも右でも、')
  say('- 変わらない（向きによらない作り）：ピッチ・上下動・有効接地時間・沈み込み（上下だけ）、gyroHf・gyroSwing（2乗）、brakingMs・brakingFixed（前後の速さの振れ幅なので前後の符号で変わらない。levelled も向きによらない）、疲れの見分けの ratioAP・apRegularity（2乗・自己相関）、付け方の確認')
  say('- 前後の符号が要るもの：signal.ts の forward（いまは値を出すだけで、前後の符号を使う判定はない）。センサーランの腰の傾き（waist.ts の LeanDetector）は2つの立ち方からの角度で、符号は立ち方 a→b の向きで決まり、スマホの向きによらない')
  say('- 上の符号が要るもの：side.ts の左右の名前（上の軸まわりの回りの向き）。上は加速度の平均なので、iOS のウェブ（符号がそろって逆）では左右の名前が入れ替わる。上の端の左右では変わらない')
  say('- 上の端の左右を知ると新しくできること：前後の符号を毎窓推し量らずに決められる（「腰の前後の傾き」の符号、前に倒れたか後ろか、ブレーキの向きを使う計算を足すとき）')
  say()

  newReading(allRecs, fixed, fixedAnkle, say)

  writeFileSync(OUT, L.join('\n') + '\n')
  expect(recs.length).toBeGreaterThan(0)
})
