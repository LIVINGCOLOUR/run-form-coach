// 動きのセンサーの値の決まり（加速度・角速度の軸の並びと符号）と、記録の印
//
// アプリの中の決まり（PhoneMeasure・記録の ax〜gz。印 MOTION_AXES = 2）：
//   軸は端末の座標（W3C・Apple とも：x＝画面の右、y＝上の端、z＝画面から外。右手系）
//   加速度：重力を含む（m/s²）。止まっていると上向きに +9.8（W3C の向き）
//   角速度：gx・gy・gz ＝ 端末の x・y・z 軸まわり（rad/s。右手の向きで正）
//
// ウェブの道（DeviceMotionEvent）から、この決まりにする（sensor.ts の toMeasure）：
//   rotationRate は alpha＝x 軸まわり・beta＝y・gamma＝z（deg/s）。W3C の仕様（6.3.2）・WebKit（DeviceMotionClientIOS.mm・WebCoreMotionManager.mm）・
//   Chromium（device_motion_event_pump.cc）がそうなっている。MDN の「alpha は z 軸まわり」は仕様と実装に合わない
//   （確かめ：sim/phone-axes.sim.ts、結果 sim/result-phone-axes.md の ①〜⑤）
//   iOS のウェブ（WebKit。Safari・Bluefy・iOS の Chrome）の accelerationIncludingGravity は、Core Motion の値（伏せずに置くと z＝−1 g）に
//   +9.80665 をかけただけなので、W3C の向きと3つの軸の符号がそろって逆。−1 をかけてそろえる（webAccSign）
// ネイティブの道（ios/RunFormCoach の RunEngine.swift・SensorEngine.swift）は、Swift の側で並びも符号もこの決まりにしてから渡す（ここでは何もしない）
//
// 記録の印（スマホ版の記録 PhoneLog.motion、センサーランの記録 SensorLog.motion）：
//   { axes: 2, accSign } … 上の決まりで書いた記録（2026-12-07 から）。accSign は、ブラウザの加速度にかけた数（iOS のウェブは −1、ほかは 1）
//   印なし … 前の記録。ウェブの道は gx＝beta・gy＝gamma・gz＝alpha（本当は y・z・x 軸まわり）で、加速度はブラウザの値のまま（iOS は符号が逆）。
//     ネイティブの道（記録の userAgent に RunFormCoachApp/、センサーランは events の host:ios-app）は、印がなくても上の決まりどおり
// Mac の道具は、記録を読むときに currentPhoneLog・currentSensorWaist を通して、いまの決まりにそろえる

export const MOTION_AXES = 2

export type MotionMark = { axes: number; accSign: 1 | -1 }
export type AccSign = 1 | -1

// iOS・iPadOS のブラウザか。UA で見る（下の webAccSign の理由）。iPad の Safari は既定で Mac の UA（Macintosh）を名のるので、
// 触れる点の数（maxTouchPoints）で分ける（Mac の Safari は 0。Mac には動きのセンサーもない）
export function isAppleMobile(ua: string, maxTouchPoints = 0): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
}

// ウェブの道の加速度にかける数（W3C の向きにそろえる）。iOS・iPadOS は −1、ほかは 1。
// 機種の見分けを、止まっているときの重力の向きなど値そのものでしないのは、3つの軸がそろって逆になっても、値からは見分けられないため：
//   止まっていれば重力の向きは端末の向き次第でどこでもよく、回り方の式（dĝ/dt = −ω × ĝ）も加速度を −1 倍しても成り立つ（sim/phone-axes.sim.ts）。
//   左右の名前（side.ts）を足首のセンサーと突き合わせて、はじめて符号が分かった（結果の ⑤：iOS のウェブで −1 をかけると 99.5% 以上で一致）
// iOS のブラウザはどれも WebKit で動く決まりなので、UA の iPhone・iPad で WebKit の決まり（符号が逆）とみる。
// 確かめていないこと：EU で WebKit 以外のエンジンを使う iOS のブラウザ（そういうブラウザがあるかも含めて未確認）、Android の Chrome 以外（Firefox など）の符号
export function webAccSign(ua: string, maxTouchPoints = 0): AccSign {
  return isAppleMobile(ua, maxTouchPoints) ? -1 : 1
}

// いまのブラウザでの webAccSign（navigator がないところ〔JavaScriptCore・Node のテスト〕は 1）
export function browserAccSign(): AccSign {
  if (typeof navigator === 'undefined' || typeof navigator.userAgent !== 'string') return 1
  return webAccSign(navigator.userAgent, navigator.maxTouchPoints ?? 0)
}

// ---- 前の記録（印なし）を読む ----
// 前の記録が、どの道で書かれたか。web は Android などの iOS でないウェブ（加速度の符号は W3C どおり）
export type LegacyPath = 'native' | 'ios-web' | 'web'

// スマホ版の記録：userAgent で見る（ネイティブは RunFormCoachApp/ を名のる。ios/RunFormCoach の WebView の設定）
export function legacyPhonePath(ua: string | undefined): LegacyPath {
  const u = ua ?? ''
  if (/RunFormCoachApp\//.test(u)) return 'native'
  return isAppleMobile(u) ? 'ios-web' : 'web'
}

// センサーランの記録：機種の欄がないので、iPhone アプリの印（events の host:ios-app。sensor/native/core.ts）がなければ iOS のウェブ（Bluefy）とみる。
// **推測：** 腰の生の値（waistRaw）を残し始めた 2026-11-14 より前の 11-06 に、Android（P20 lite）は使わないと本人が決めていて、
// センサーランはいつも iPhone の Bluefy で走っていた（CLAUDE.local.md）。Android のウェブで走ったセンサーランの記録があれば、加速度の符号を取り違える
export function legacySensorPath(events: readonly [number, string][] | undefined): LegacyPath {
  return events?.some(([, x]) => x === 'host:ios-app') ? 'native' : 'ios-web'
}

// 前の記録の1行の値（ax, ay, az, gx, gy, gz）を、いまの決まりにする。gx〜gz がない（null）行はそのまま
//   ウェブ：記録の gx は本当は y 軸まわり、gy は z、gz は x → x ← gz、y ← gx、z ← gy。iOS のウェブは加速度に −1
export function legacyToCurrent(path: LegacyPath, a: [number, number, number], w: [number | null, number | null, number | null]) {
  if (path === 'native') return { a, w }
  const s = path === 'ios-web' ? -1 : 1
  return { a: [a[0] * s, a[1] * s, a[2] * s] as [number, number, number], w: [w[2], w[0], w[1]] as [number | null, number | null, number | null] }
}

// 生の値の行（cols の名前で ax〜gz を探す）を、いまの決まりにした新しい行にする。もとの行は変えない
export function legacyRows(rows: readonly (number | null)[][], cols: readonly string[], path: LegacyPath): (number | null)[][] {
  if (path === 'native') return rows.map((r) => r)
  const [ix, iy, iz, gx, gy, gz] = ['ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => cols.indexOf(n))
  const s = path === 'ios-web' ? -1 : 1
  const neg = (v: number | null) => (v === null || v === undefined ? v : v === 0 ? 0 : v * s)
  return rows.map((r) => {
    const o = r.slice()
    if (ix >= 0) o[ix] = neg(r[ix])
    if (iy >= 0) o[iy] = neg(r[iy])
    if (iz >= 0) o[iz] = neg(r[iz])
    if (gx >= 0 && gy >= 0 && gz >= 0) {
      o[gx] = r[gz]
      o[gy] = r[gx]
      o[gz] = r[gy]
    }
    return o
  })
}

// スマホ版の記録（PhoneLog の形）を、いまの決まりにそろえたものにする。印があればそのまま返す。
// 生の値（rows）だけを直す。1秒ごとの値（seconds）のうち、角速度の並びに依存する brakingMs・gyroLevel・gyroSwing・sideOk〜peakR と、
// 加速度の符号に依存する upX・upY・upZ は、前の読みで出した値のまま（直した値は、生の値を PhoneRun に通し直して出す）
// 同じ記録を何度も読むので、直したものを覚えておく（もとの記録の中身は変えない前提）
const phoneCache = new WeakMap<object, unknown>()
export function currentPhoneLog<T extends { rows: (number | null)[][]; columns: readonly string[]; device?: { userAgent?: string }; motion?: MotionMark }>(log: T): T & { motion: MotionMark; motionFrom?: LegacyPath } {
  if (log.motion && log.motion.axes >= MOTION_AXES) return log as T & { motion: MotionMark }
  const hit = phoneCache.get(log)
  if (hit) return hit as T & { motion: MotionMark; motionFrom?: LegacyPath }
  const path = legacyPhonePath(log.device?.userAgent)
  // 印の accSign は「ブラウザの加速度にかけた数」：iOS のウェブは −1（ここで直した）、ほか（Android のウェブ・ネイティブ）は 1
  const out = { ...log, rows: legacyRows(log.rows, log.columns, path), motion: { axes: MOTION_AXES, accSign: (path === 'ios-web' ? -1 : 1) as AccSign }, motionFrom: path }
  phoneCache.set(log, out)
  return out
}

// センサーランの記録の腰のスマホ（sensors.waistRaw と、1秒ごとの重力の向き sec の wgx・wgy・wgz）を、いまの決まりにそろえる。
// 印は sensors.motion。events は記録（RunLog）の events（iPhone アプリの印 host:ios-app を見る）。sensors の中身を直した新しい sensors を返す（もとの記録は変えない）。
// 2つの立ち方の向き（sensors.waist の a・b）は直さない（腰の傾きは a・b どうしの角度で、符号がそろって逆でも同じ）
type SensorPart = { motion?: MotionMark; waistRawCols?: readonly string[]; waistRaw?: (number | null)[][]; secCols?: readonly string[]; sec?: (number | null)[][] }
export function currentSensorWaist<S extends SensorPart>(sensors: S, events: readonly [number, string][] | undefined): { sensors: S & { motion: MotionMark }; path: LegacyPath | null } {
  if (sensors.motion && sensors.motion.axes >= MOTION_AXES) return { sensors: sensors as S & { motion: MotionMark }, path: null }
  const path = legacySensorPath(events)
  if (path === 'native') return { sensors: { ...sensors, motion: { axes: MOTION_AXES, accSign: 1 } }, path }
  const out: S & { motion: MotionMark } = { ...sensors, motion: { axes: MOTION_AXES, accSign: path === 'ios-web' ? -1 : 1 } }
  if (sensors.waistRaw && sensors.waistRawCols) out.waistRaw = legacyRows(sensors.waistRaw, sensors.waistRawCols, path)
  // 1秒ごとの重力の向き（ならした加速度の向き）は、加速度と同じく符号を直す
  if (sensors.sec && sensors.secCols && path === 'ios-web') {
    const ks = ['wgx', 'wgy', 'wgz'].map((n) => sensors.secCols!.indexOf(n)).filter((k) => k >= 0)
    if (ks.length) {
      out.sec = sensors.sec.map((r) => {
        const o = r.slice()
        for (const k of ks) if (typeof o[k] === 'number') o[k] = o[k] === 0 ? 0 : -(o[k] as number)
        return o
      })
    }
  }
  return { sensors: out, path }
}
